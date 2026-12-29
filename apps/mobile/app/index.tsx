import type { ScrollViewInstance, TextInputInstance, ViewInstance } from "react-native";
import { Ionicons } from "@expo/vector-icons";
import * as Haptics from "expo-haptics";
import { BlurTargetView } from "expo-blur";
import {
  Redirect,
  Stack,
  type Href,
  useFocusEffect,
  useIsFocused,
  useLocalSearchParams,
  usePreventRemove,
  useRouter,
} from "expo-router";
import {
  type ReactNode,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import {
  BackHandler,
  Keyboard,
  Linking,
  Platform,
  Pressable,
  RefreshControl,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  useWindowDimensions,
  View,
} from "react-native";
import { SafeAreaView, useSafeAreaInsets } from "react-native-safe-area-context";
import { Gesture, GestureDetector } from "react-native-gesture-handler";
import { BottomSheet, type SheetAction } from "../components/BottomSheet";
import { CustomerListOptions } from "../components/CustomerListSheet";
import { ConfirmDialog } from "../components/ConfirmDialog";
import { Button } from "../components/Button";
import { EmptyState } from "../components/EmptyState";
import { DeviceContactResults } from "../components/DeviceContactResults";
import type { DeviceContact } from "../lib/contacts-sync";
import { preparePersonDraft } from "../lib/person-draft";
import { InventoryHome } from "../components/inventory/InventoryHome";
import {
  HomeTabBar,
  useHomeTabMotion,
  type DockScroll,
  homeTabClearance,
  homeTabCopy,
  type HomeTab,
} from "../components/HomeTabBar";
import { DashboardPage } from "./summary";
import { BooksPage, HawalaTab } from "../components/BooksPage";
import { FloatingAddButton, FLOATING_ADD_CLEARANCE } from "../components/NewBillButton";
import { AllKaataResults, SearchScope } from "../components/AllKaataResults";
import type { AllKaataSearchResult } from "../lib/all-kaata-search";
import {
  FullNotificationInbox,
  NotificationPreview,
  useNotificationInbox,
} from "../components/NotificationInbox";
import { useNotificationDropdown } from "../components/NotificationDropdown";
import { KeptTab } from "../components/KeptTab";
import { LoadingIndicator } from "../components/LoadingIndicator";
import { LoadingSkeleton } from "../components/LoadingSkeleton";
import { RialReview } from "../components/RialReview";
import { LostHawalas } from "../components/LostHawalas";
import { CustomerRows, PendingCustomerRows, type CustomerRowsProps } from "../components/CustomerRows";
import { HomeBalanceSummary } from "../components/HomeBalanceSummary";
import { HomeBalanceFilterSwipe } from "../components/HomeBalanceFilterSwipe";
import { HomePersonalBackupOffer } from "../components/HomePersonalBackupOffer";
import { HiddenCustomersSection } from "../components/HiddenCustomersSection";
import { HomeSafetyLine } from "../components/HomeSafetyLine";
import { HomeFriendsSection } from "../components/HomeFriendsSection";
import { SettledAccountsSection } from "../components/SettledAccountsSection";
import { PeopleSearchSection } from "../components/PeopleSearchSection";
import { usePeopleSearch } from "../lib/people-search";
import {
  HomeFilterPopover,
  type FilterAnchor,
  type FilterViewport,
} from "../components/HomeFilterPopover";
import { SelectionToolbar } from "../components/SelectionToolbar";
import { bannerShape, SponsorBanner, SponsorBannerSpace } from "../components/SponsorBanner";
import { SponsorButton, SponsorButtonSpace } from "../components/SponsorButton";
import { SponsorSlot } from "../components/SponsorSlot";
import { createListRest, type ListRest } from "../lib/list-rest";
import { useSponsorPlacement } from "../lib/sponsor-placement";
import { SearchKeyboardFooter, SearchKeyboardFrame } from "../components/SearchKeyboardMotion";
import {
  currencyBalances,
  personCurrencyRows,
  selectedPeopleByCurrency,
} from "../lib/multi-currency-view";
import {
  ProfileSettingsSheet,
  type ProfileSettingsProps,
} from "../components/ProfileSettingsSheet";
import { ToastHost, useToast } from "../components/Toast";
import { UpdateBanner } from "../components/UpdateBanner";
import { useAppMeta } from "../lib/app-meta-context";
import { colors } from "../lib/colors";
import { subscribeBackgroundCycle } from "../lib/background-cycle";
import { splitSearchQuery } from "../lib/contacts-merge";
import { customerReference, namesakeCodes } from "../lib/customer-reference";
import { getCurrentDefaultCountryCode, normalizePhone } from "../lib/phone";
import { normalize, searchCustomerMatches } from "../lib/search";
import {
  applyVaultCurrency,
  getCurrentCurrencyCode,
  getCurrencyLabel,
  getEnabledCurrencies,
  useCurrency,
} from "../lib/currency";
import { prepareKaataRights, type PreparedRights } from "../lib/use-kaata-rights";
import { VaultPickerSheet, type VaultPickerItem } from "../components/VaultPickerSheet";
import {
  applyForCurrentSession,
  applyForUnchangedLocalSession,
  captureCurrentSession,
  getSessionUser,
  type SessionUser,
  signOut,
} from "../lib/auth";
import { phoneOnlyWork } from "../lib/account-deletion-backup";
import {
  getActiveVaultArchivedAt,
  getActiveVaultArchivedState,
  getAppMeta,
  getLocalSelf,
  listActiveVaults,
  listAllPeopleForSearch,
  listRestorableVaults,
  setAppMeta,
} from "../lib/db";
import {
  clearActiveVaultId,
  getAccountIdSync,
  getActiveVaultId,
  getActiveVaultIdSyncMaybe,
  getInstallIdSync,
  getLimitedState,
  getSessionAccountIdSync,
  isLimitedVault,
  onAccountIdentityChanged,
  onLimitedAccessChanged,
  setActiveVaultId,
} from "../lib/db-tx";
import { readCustomerGroups, type CustomerGroup } from "../lib/customer-groups";
import {
  availableCustomerGroupFilter,
  availableCustomerCurrencyFilter,
  customerInvitationDeadlines,
  customerInvitationHint,
  customerPinsKey,
  DEFAULT_CUSTOMER_LIST,
  hiddenSettledCustomersKey,
  homeCustomerSections,
  parseCustomerIds,
  parseHomeCustomerListPreference,
  selectSearchCustomers,
  selectedCustomerGroupIds,
  selectedCustomerCurrencyCodes,
  type CustomerBalanceFilter,
  type CustomerListPreference,
} from "../lib/customer-list";
import {
  creditStatusForBalance,
  readCreditPoliciesForPeople,
  refreshCreditPolicies,
  type CreditPolicy,
} from "../lib/credit-limits";
import { onCreditPoliciesChanged } from "../lib/credit-policy-events";
import type { CreditStatus } from "../components/CreditStatusBadge";
import { useLedgerRefresh } from "../lib/ledger-events";
import type { MissingVaultOffer } from "../lib/recovery";
import { syncActiveVaultNow } from "../lib/sync";
import { bidiIsolate, rowDir, textDir, useIsRTL } from "../lib/direction";
import { fonts, sansLineHeight } from "../lib/fonts";
import { editText } from "../lib/edit-text";
import { rememberPerson } from "../lib/first-frame";
import { rememberedHome, rememberHome } from "../lib/home-memory";
import { creditAlertObservationPaused } from "../lib/credit-alert-observation";
import { belongsToOpenKaata, currentAmounts, customerScope, useCustomerScope } from "../lib/home-scope";
import { keepSame, keepSameRows } from "../lib/keep-same";
import { noChoices, onListChoicesChanged, readListChoices } from "../lib/list-choices";
import {
  isSharedCustomer,
  needsQuestion,
  reviewQuestion,
  type RemovalPrompt,
  showInList,
  removeReviewed,
} from "../lib/quick-removal";
import { holdCustomerStartPicture } from "../lib/start-picture";
import { getLocale, t } from "../lib/i18n";
import { KAATA_USE_KEY, parseKaataUse, type KaataUse } from "../lib/kaata-use";
import { useTransactionAccess } from "../lib/transactions";
import { hasGold, refreshPro, usePro } from "../lib/pro";
import { gravatarUrl } from "../lib/profile-photo";
import { useSessionProfile } from "../lib/use-session-profile";
import { usePrimary } from "../lib/primary-theme";
import { icon, TOUCH_MIN, typography } from "../lib/tokens";
import { transferCopy } from "../lib/transfer-copy";
import { movableCurrency } from "../lib/transfer-fill";
import { useActiveVaultWriteCaps } from "../lib/use-vault-role";
import {
  shouldPromptBatteryExemption,
  markBatteryExemptionPrompted,
  requestBatteryExemption,
  isIgnoringBatteryOptimizations,
  shouldPromptOemAutostart,
  markOemAutostartPrompted,
  openOemAutostartSettings,
} from "../lib/battery-exemption";
import type { PersonWithBalance, Self } from "../lib/types";
import { personSharedAccountStatus } from "../lib/tabs/link-status";
import { useInvitationTime } from "../lib/tabs/use-invitation-time";
import { useStoreReviewPrompt } from "../lib/use-store-review-prompt";
import { hasCustomerLedgerActivity, isSettledCustomer } from "../lib/settled-customers";

const TOAST_GAP = 12;
const HEADER_GUTTER = 16;
const HEADER_GAP = 8;
const HEADER_SWITCHER_RESERVE = 80;
const HEADER_TITLE_ALLOWANCE = 120;
const EMPTY_PEOPLE: PersonWithBalance[] = [];
const EMPTY_PERSON_IDS: ReadonlySet<string> = new Set();
const EMPTY_CURRENCIES: string[] = [];
const EMPTY_SEARCH_RELEVANCE = new Map<string, number>();
const thisMinute = () => Math.floor(Date.now() / 60_000) * 60_000;

/**
 * ONE sync toggle: enabling Nearby sync also turns on the native background
 * engine (there is no foreground-only sync — sync IS background sync). Sets the
 * bg-mesh + native-engine flags (JS app_meta + native SharedPrefs, both persist)
 * and injects the device seed so the resident native engine can sign post-kill.
 * Idempotent + best-effort; never throws into the toggle path.
 */
async function applyFullSync(enabled: boolean): Promise<void> {
  try {
    await setAppMeta("bg_mesh_enabled", enabled ? "1" : "0");
    await setAppMeta("native_engine_enabled", enabled ? "1" : "0");
    const bt = await import("../modules/kaata-bt-classic");
    await bt.setBgMeshEnabled(enabled);
    await bt.setNativeEngineEnabled(enabled);
    if (enabled) {
      const { ensureDeviceKey, getDeviceSeedB64 } = await import("../lib/mesh/device-key");
      await ensureDeviceKey();
      const seed = await getDeviceSeedB64();
      if (seed) await bt.setMeshDeviceSeed(seed);
    }
    const { reconcileBgCatchup } = await import("../lib/mesh/bg-task");
    await reconcileBgCatchup();
  } catch (err) {
    if (__DEV__) console.warn("[home] applyFullSync failed", err);
  }
}

type HomeTabView = HomeTab | "notifications";
type HomeView = HomeTabView | "search";
type KaataSwitch = { id: string; account: string | null; tab: HomeView };

export default function HomeScreen({ searchPage = false }: { searchPage?: boolean } = {}) {
  const { width, fontScale = 1 } = useWindowDimensions();
  const largeText = fontScale > 1.3;
  const router = useRouter();
  const focused = useIsFocused();
  const [selectedTab, setTab] = useState<HomeTabView>("home");
  const [useCase, setUseCase] = useState<KaataUse>(() => parseKaataUse(null));
  const [useCaseBusy, setUseCaseBusy] = useState(false);
  const useCaseVersion = useRef(0);
  const savingUseCase = useRef(false);
  const tab = searchPage && selectedTab !== "notifications" ? "search" : selectedTab;
  const inboxReturn = useRef<HomeTab>("home");
  const tabRef = useRef(tab);
  tabRef.current = tab;
  const searching = tab === "search";
  const browsing = tab === "home" || searching;
  const toast = useToast();
  // The foreground sync notification can open settings directly.
  const params = useLocalSearchParams<{ menu?: string }>();
  const insets = useSafeAreaInsets();
  const { forceUpdate } = useAppMeta();
  // Subscribes to locale changes — flipping language in Settings re-renders
  // this screen (and all its children) without an app restart. Strings via
  // t() refresh on the same render.
  const isRTL = useIsRTL();
  const sessionAccountId = useSyncExternalStore(
    onAccountIdentityChanged,
    getSessionAccountIdSync,
    getSessionAccountIdSync,
  );
  const friendsOpening = useRef(false);

  const selectedCurrency = useCurrency();
  const gold = usePro();
  const primary = usePrimary();
  const tabMotion = useHomeTabMotion();
  // What the list showed last in this kaata: the search page and a page that is built
  // again start with it, and read everything themselves under it.
  const liveScope = useCustomerScope();
  const [warm] = useState(rememberedHome);
  const known = warm?.amounts === "current" ? warm.picture : null;
  const [rowOwner, setRowOwner] = useState(known && warm ? warm.scope : null);
  const rowOwnerRef = useRef(rowOwner);
  rowOwnerRef.current = rowOwner;
  // An entry that just arrived makes these amounts a moment old, not wrong to show:
  // they stay until the next read has the new ones. Another account, kaata or role
  // hides them at once.
  const amountsKnown = belongsToOpenKaata(rowOwner);
  const amountsCurrent = currentAmounts(rowOwner);
  const [self, setSelf] = useState<Self | null>(known?.self ?? null);
  const [summarySnapshot, setSummarySnapshot] = useState<{
    vaultId: string | null;
    accountId: string | null;
    balances: ReturnType<typeof currencyBalances>;
  } | null>(known?.summary ?? null);
  const [keyboardShown, setKeyboardShown] = useState(false);
  const tabBarHeight = homeTabClearance(insets.bottom);
  const [searchFocused, setSearchFocused] = useState(false);
  // Android's native resize precedes did-show; prepare its controls on focus.
  // iOS movement is driven by native keyboard progress, not these UI flags.
  const keyboardLayoutShown = keyboardShown || (Platform.OS === "android" && searchFocused);
  // Search has its own keyboard-aware footer and no tab bar. Other pages
  // scroll behind the glass and only need clearance at the end of the list.
  const bottomClearance =
    tab === "notifications" ? insets.bottom : searching || keyboardLayoutShown ? 0 : tabBarHeight;
  const tabBlurTargetRef = useRef<ViewInstance>(null);
  const searchInputRef = useRef<TextInputInstance>(null);
  const dismissingSearchKeyboard = useRef(false);
  const overlaySurfaceRef = useRef<ViewInstance>(null);
  const filterBlurTargetRef = useRef<ViewInstance>(null);
  const filterTriggerRef = useRef<ViewInstance>(null);
  const filterMeasureVersion = useRef(0);
  const [filterAnchor, setFilterAnchor] = useState<FilterAnchor | null>(null);
  const [filterViewport, setFilterViewport] = useState<FilterViewport>({ width: 0, height: 0 });
  const [allPeople, setAllPeople] = useState<PersonWithBalance[]>(known?.people ?? []);
  const [peopleScope, setPeopleScope] = useState<{
    vaultId: string | null;
    accountId: string | null;
    currency: string;
    currencies: string[];
  } | null>(known?.peopleScope ?? null);
  // The time under each name, worked out again when the list was read.
  const [labelsAt, setLabelsAt] = useState(thisMinute);
  const [query, setCustomerQuery] = useState("");
  const customerQuery = searching ? query : "";
  const [allKaatas, setAllKaatas] = useState(false);
  const localQuery = allKaatas ? "" : customerQuery;
  const [filtersExpanded, setFiltersExpanded] = useState(false);
  const filtersExpandedRef = useRef(filtersExpanded);
  filtersExpandedRef.current = filtersExpanded;
  const homeGeneration = useRef(0);
  const homeRequest = homeGeneration.current;
  const refreshOwner = useRef<number | null>(null);
  const [refreshingHome, setRefreshingHome] = useState<number | null>(null);
  const [missingBooks, setMissingBooks] = useState<MissingVaultOffer | null>(null);
  const offerRef = useRef<MissingVaultOffer | null>(null);
  const showMissingBooks = useCallback((offer: MissingVaultOffer | null) => {
    offerRef.current = offer;
    setMissingBooks(offer);
  }, []);
  useEffect(() => {
    homeGeneration.current++;
    showMissingBooks(null);
    setFiltersExpanded(false);
    filterMeasureVersion.current++;
    setFilterAnchor(null);
  }, [selectedCurrency, showMissingBooks]);
  const dismissKeyboard = useCallback(() => {
    if (Platform.OS === "android" && Keyboard.isVisible()) dismissingSearchKeyboard.current = true;
    searchInputRef.current?.blur();
    setSearchFocused(false);
    Keyboard.dismiss();
  }, []);
  const [customerGroups, setCustomerGroups] = useState<CustomerGroup[]>(known?.groups ?? []);
  const [groupByPerson, setGroupByPerson] = useState<Record<string, string[]>>(
    known?.groupByPerson ?? {},
  );
  const [savedListPreference, setListPreference] = useState<CustomerListPreference>(
    known?.preference ?? DEFAULT_CUSTOMER_LIST,
  );
  const [customerPins, setCustomerPins] = useState<ReadonlySet<string> | null>(known?.pins ?? null);
  const [hiddenSettledCustomers, setHiddenSettledCustomers] = useState(
    known?.hiddenSettled ?? EMPTY_PERSON_IDS,
  );
  const [choices, setChoices] = useState(known?.choices ?? noChoices);
  const pinVersion = useRef(0);
  const savingPin = useRef(false);
  const [creditByCurrency, setCreditByCurrency] = useState<
    Record<string, Record<string, CreditStatus>>
  >(known?.credit ?? {});
  const preferenceVersion = useRef(0),
    loadGeneration = useRef(0);
  const locale = getLocale();
  const labels = homeTabCopy[locale];
  const [sheetFor, setSheetFor] = useState<PersonWithBalance | null>(null);
  const [confirmDeleteFor, setConfirmDeleteFor] = useState<PersonWithBalance | null>(null);
  const singleDeleteRef = useRef(confirmDeleteFor);
  singleDeleteRef.current = confirmDeleteFor;
  const [selectionMode, setSelectionMode] = useState(false);
  const [selectedPersonIds, setSelectedPersonIds] = useState<string[]>([]);
  const [selectionPrompt, setSelectionPrompt] = useState<RemovalPrompt | null>(null);
  const [singlePrompt, setSinglePrompt] = useState<RemovalPrompt | null>(null);
  const [confirmRemoveIds, setConfirmRemoveIds] = useState<string[] | null>(null);
  const confirmingIdsRef = useRef(confirmRemoveIds);
  confirmingIdsRef.current = confirmRemoveIds;
  const selectionConfirmationVersion = useRef(0);
  const [selectionBusy, setSelectionBusy] = useState(false);
  const selectionBusyRef = useRef(false);
  const selectionGeneration = useRef(0);
  const selectionOwnerActive = useRef(false);
  const closeSelection = useCallback(() => {
    if (selectionBusyRef.current) return;
    selectionConfirmationVersion.current++;
    selectionGeneration.current++;
    setSelectionMode(false);
    setSelectedPersonIds([]);
    setConfirmRemoveIds(null);
  }, []);
  const [loaded, setLoaded] = useState(known !== null);
  const [loadError, setLoadError] = useState(false);
  const inbox = useNotificationInbox();
  const inboxSource = useRef(inbox);
  inboxSource.current = inbox;
  const [notificationDropdownVisible, setNotificationDropdownVisible] = useState(false);
  const [cachedUser, setCachedUser] = useState<SessionUser | null>(known?.user ?? null);
  const [vaultPickerVisible, setVaultPickerVisible] = useState(false);
  // Carry a tab across a deliberate picker change only. External book changes
  // (including a different login or a cross-book customer link) reset to Home.
  const picked = useRef<KaataSwitch | null>(null);
  // Known since the start of the app, so the rights are read beside the list and not
  // after it: the tab bar, the badge and the add button come with the first rows.
  const [activeVaultId, setActiveVaultIdState] = useState<string | null>(getActiveVaultIdSyncMaybe);
  const [activeAccountId, setActiveAccountId] = useState<string | null>(getAccountIdSync);
  const sessionUser = useSessionProfile(
    activeAccountId === sessionAccountId ? sessionAccountId : null,
    cachedUser,
    focused && !searchPage,
  );
  const gravatar = useMemo(() => gravatarUrl(sessionUser?.email), [sessionUser?.email]);
  const [hasAccountBinding, setHasAccountBinding] = useState(known?.bound ?? false);
  const previousAccount = useRef(activeAccountId);
  // Search is available to every role. Customer and group actions each wait
  // for the permission read for this Kaata and account.
  const caps = useActiveVaultWriteCaps(activeVaultId);
  const canAccessTransactions = useTransactionAccess(activeVaultId);
  const currentVaultScope =
    activeVaultId != null &&
    liveScope?.vaultId === activeVaultId &&
    activeVaultId === getActiveVaultIdSyncMaybe() &&
    activeAccountId === getAccountIdSync();
  const canCreate = caps.resolved && caps.canAddPerson && currentVaultScope;
  const canEditPerson = caps.resolved && caps.canEditPerson && currentVaultScope;
  const canManageGroups = caps.resolved && caps.canManageGroups && currentVaultScope;
  const fullBook = currentVaultScope && !isLimitedVault(activeVaultId);
  const canTransfer = caps.resolved && caps.canCreate && fullBook;
  const showTransactions = fullBook && canAccessTransactions === true;
  const transactionTab = tab === "transactions" || tab === "hawala";
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  useEffect(() => {
    homeGeneration.current++;
    showMissingBooks(null);
    setFiltersExpanded(false);
    filterMeasureVersion.current++;
    setFilterAnchor(null);
    setCustomerQuery("");
    const request = picked.current;
    picked.current = null;
    // Notification links may have to activate their Kaata before navigating.
    const inboxOpen =
      tabRef.current === "notifications" && previousAccount.current === activeAccountId;
    previousAccount.current = activeAccountId;
    const deliberate =
      request &&
      request.id === activeVaultId &&
      request.account === activeAccountId &&
      request.tab === tabRef.current;
    if (!deliberate && !inboxOpen) setTab("home");
    setVaultPickerVisible(false);
    setAllKaatas(false);
    setSheetFor(null);
    setConfirmDeleteFor(null);
  }, [activeVaultId, activeAccountId, showMissingBooks]);
  useEffect(() => {
    // Switching currency can render before the new book has finished loading.
    // Keep the old data hidden until both the identity and access check match.
    if (!currentVaultScope) return;
    const unavailable = (view: HomeView) =>
      ((view === "inventory" || view === "hawala") && view !== useCase) ||
      ((view === "dashboard" || view === "inventory") && !fullBook) ||
      ((view === "transactions" || view === "hawala") &&
        (!fullBook || canAccessTransactions === false));
    if (unavailable(tab)) setTab("home");
    if (unavailable(inboxReturn.current)) inboxReturn.current = "home";
  }, [tab, currentVaultScope, fullBook, canAccessTransactions, useCase]);
  // D-ARCHIVED-VAULT-FILTER: `vaults` holds only open kaatas; the picker's list
  // of deleted ones reads `archivedVaults`.
  const [vaults, setVaults] = useState<VaultPickerItem[]>(known?.vaults ?? []);
  const [pickerRights, setPickerRights] = useState<PreparedRights | null>(null);
  const plannedRights = useRef<PreparedRights | null>(null);
  const limited = useSyncExternalStore(onLimitedAccessChanged, getLimitedState, getLimitedState);
  const pickerItems = [
    ...vaults.filter((row) => !isLimitedVault(row.id)),
    ...limited.books
      .filter((row) => row.active && row.owner === sessionAccountId)
      .map(({ id, name, currency }) => ({ id, name, currency, archived: false })),
  ];
  const multipleBooks =
    fullBook && vaults.some((book) => book.id !== activeVaultId && !isLimitedVault(book.id));
  // A sign-out keeps the ledger on the phone. Only a never-linked local
  // owner can search across books without re-establishing their session.
  const boundWithoutSession = hasAccountBinding && !sessionAccountId;
  const canSearchAcross =
    multipleBooks && !boundWithoutSession && activeAccountId === sessionAccountId;
  useEffect(() => {
    if (allKaatas && (!searching || !multipleBooks)) {
      // Never send a private cross-book query to the directory on access loss.
      setCustomerQuery("");
      setAllKaatas(false);
    }
  }, [allKaatas, searching, multipleBooks]);
  const openLimited = (vaultId: string) => {
    if (!isLimitedVault(vaultId)) return false;
    router.push({ pathname: "/vault/limited", params: { vaultId } });
    return true;
  };
  const [archivedVaults, setArchivedVaults] = useState<
    Awaited<ReturnType<typeof listRestorableVaults>>
  >([]);
  const [shopModeEnabled, setShopModeEnabled] = useState(false);
  const [shopModeBusy, setShopModeBusy] = useState(false);
  // Cloud backup channel — default ON when the key is unset (existing signed-in
  // installs synced unconditionally before the toggle). See AutoSync gate.
  // Phase 6: live peer count for the Sync toggle subtitle. Subscribed
  // via mesh.onShopModeStatusChange() in the mount effect below so the
  // UI updates without a 10s app_meta poll lag.
  const [meshActivePeers, setMeshActivePeers] = useState(0);
  // Phase 5.1 battery-optimization exemption prompt — fires the FIRST
  // time the user toggles Shop Mode on. After resolution we record the
  // prompt in app_meta so it never re-prompts.
  const [batteryDialogOpen, setBatteryDialogOpen] = useState(false);
  // OEM autostart / protected-apps prompt (MIUI/EMUI etc.) — the killer the Doze
  // whitelist doesn't cover. Shown once, after the battery step, only on a device
  // that actually has such a screen.
  const [oemDialogOpen, setOemDialogOpen] = useState(false);
  // BLE "Don't ask again" recovery — the OS suppresses the permission
  // dialog, so the only path forward is system settings.
  const [bleSettingsDialogOpen, setBleSettingsDialogOpen] = useState(false);
  // Sign-in, recovery and the different-account guard live on /sign-in.
  // Sign-out still runs here and blocks interactions until the local session
  // and the home view have both refreshed.
  const [signingOut, setSigningOut] = useState(false);
  // UX critique #6 — sign-out is destructive enough to warrant a ConfirmDialog
  // per the documented contract in design-tokens.ts. The sheet's danger-styled
  // NavRow opens this dialog; only on confirmation do we actually wipe the
  // local session.
  const [signOutConfirm, setSignOutConfirm] = useState(false);
  const [signOutWarning, setSignOutWarning] = useState("");
  const checkingSignOut = useRef(false);

  // Keep the exit hint's timestamp across focus-effect subscriptions.
  const lastBackPressRef = useRef(0);

  const load = useCallback(async () => {
    const generation = ++loadGeneration.current;
    const prefVersion = preferenceVersion.current;
    const requestedUseVersion = useCaseVersion.current;
    const requestedPinVersion = pinVersion.current;
    const requestedVault = getActiveVaultIdSyncMaybe();
    const source = customerScope(requestedVault);
    const requestedAccount = getAccountIdSync();
    let requestedCurrency = getCurrentCurrencyCode();
    const current = () =>
      mounted.current &&
      generation === loadGeneration.current &&
      (!source || currentAmounts(source)) &&
      getActiveVaultIdSyncMaybe() === requestedVault &&
      getAccountIdSync() === requestedAccount &&
      getCurrentCurrencyCode() === requestedCurrency;
    // The whole body is guarded: any rejection here (SQLite error,
    // SecureStore decrypt failure after a backup-restore to a new phone)
    // previously meant setLoaded(true) never ran — an infinite spinner on
    // the ROOT screen with no retry and no back.
    try {
      await applyVaultCurrency(requestedVault);
      if (
        generation !== loadGeneration.current ||
        getActiveVaultIdSyncMaybe() !== requestedVault ||
        getAccountIdSync() !== requestedAccount
      )
        return;
      requestedCurrency = getCurrentCurrencyCode();
      const peopleRead = !source ? Promise.resolve([] as PersonWithBalance[]) : listAllPeopleForSearch(requestedVault, requestedCurrency, {
        allCurrencies: true,
      });
      const [s, searchList, balances, user, vaultId, shopRaw, enabledCurrencies, binding, useRaw] =
        await Promise.all([
          getLocalSelf(),
          peopleRead,
          peopleRead.then((people) => currencyBalances(people, requestedCurrency)),
          getSessionUser(requestedAccount).catch(() => null),
          getActiveVaultId(),
          getAppMeta("shop_mode_enabled"),
          requestedVault ? getEnabledCurrencies(requestedVault) : Promise.resolve([]),
          requestedAccount ?? getAppMeta("account_id"),
          getAppMeta(KAATA_USE_KEY).catch(() => undefined),
        ]);
      const [
        groupState,
        prefRaw,
        legacySearchRaw,
        pinsRaw,
        hiddenSettledRaw,
        creditPolicies,
        listChoices,
      ] = await Promise.all([
        vaultId && source
          ? readCustomerGroups(vaultId)
          : Promise.resolve({ groups: [], groupByPerson: {}, groupsByPerson: {} }),
        vaultId
          ? getAppMeta(`customer_home:${requestedAccount ?? "local"}:${vaultId}`)
          : Promise.resolve(null),
        vaultId
          ? getAppMeta(`customer_search:${requestedAccount ?? "local"}:${vaultId}`)
          : Promise.resolve(null),
        vaultId
          ? getAppMeta(customerPinsKey(requestedAccount, vaultId)).catch(() => undefined)
          : Promise.resolve(undefined),
        vaultId
          ? getAppMeta(hiddenSettledCustomersKey(requestedAccount, vaultId)).catch(() => null)
          : Promise.resolve(null),
        vaultId
          ? Promise.all(
              [
                ...new Set(
                  searchList.flatMap((person) =>
                    personCurrencyRows(person).map((row) => row.currency ?? requestedCurrency),
                  ),
                ),
              ].map(
                async (code) => [code, await readCreditPoliciesForPeople(vaultId, code)] as const,
              ),
            ).then((rows) => Object.fromEntries(rows))
          : Promise.resolve<Record<string, Record<string, CreditPolicy>>>({}),
        // Who is kept out of the list belongs to its first frame. A choice that
        // can't be read shows everybody.
        vaultId ? readListChoices(vaultId).catch(() => noChoices) : Promise.resolve(noChoices),
      ]);
      if (!current() || requestedVault !== vaultId) return;
      if (useRaw !== undefined && requestedUseVersion === useCaseVersion.current) {
        setUseCase(parseKaataUse(useRaw));
      }
      // Everything below keeps the old objects where nothing changed, so a return
      // to Home draws only the rows that are different now.
      setSelf((old) => keepSame(old, s));
      // One directory feeds Home and contact lookup. A first or last tally
      // changes Home membership without archiving or recreating the contact.
      setRowOwner(source);
      setAllPeople((old) => keepSameRows(old, searchList));
      setLabelsAt(thisMinute());
      const nextScope = {
        vaultId: requestedVault,
        accountId: requestedAccount,
        currency: requestedCurrency,
        currencies: [
          ...new Set([
            ...enabledCurrencies,
            ...searchList.flatMap((person) =>
              personCurrencyRows(person).map((row) => row.currency ?? requestedCurrency),
            ),
          ]),
        ].filter((code) => /^[A-Z]{3}$/.test(code)),
      };
      setPeopleScope((old) => keepSame(old, nextScope));
      setSummarySnapshot((old) =>
        keepSame(old, { vaultId: requestedVault, accountId: requestedAccount, balances }),
      );
      setCustomerGroups((old) => keepSame(old, groupState.groups));
      const nextGroups: Record<string, string[]> =
        groupState.groupsByPerson ??
        Object.fromEntries(
          Object.entries(groupState.groupByPerson).map(([id, group]) => [id, group ? [group] : []]),
        );
      setGroupByPerson((old) => keepSame(old, nextGroups));
      const nextCredit: Record<string, Record<string, CreditStatus>> = Object.fromEntries(
        Object.entries(creditPolicies).map(([code, policies]) => [
          code,
          Object.fromEntries(
            searchList.flatMap((person): [string, CreditStatus][] => {
              const row = personCurrencyRows(person).find(
                (balance) => (balance.currency ?? requestedCurrency) === code,
              );
              return row
                ? [
                    [
                      person.id,
                      row.tab_unsynced === 1
                        ? "none"
                        : creditStatusForBalance(policies[person.id] ?? null, row.balance),
                    ],
                  ]
                : [];
            }),
          ),
        ]),
      );
      setCreditByCurrency((old) => keepSame(old, nextCredit));
      if (prefVersion === preferenceVersion.current) {
        const preference = parseHomeCustomerListPreference(prefRaw, legacySearchRaw);
        preference.group = availableCustomerGroupFilter(preference.group, groupState.groups);
        setListPreference((old) => keepSame(old, preference));
      }
      // A ledger refresh can start just before a pin is saved. Never replace
      // that write with an older read, or overwrite an unreadable preference.
      if (requestedPinVersion === pinVersion.current) {
        const pins = pinsRaw === undefined ? null : parseCustomerIds(pinsRaw);
        setCustomerPins((old) => keepSame(old, pins));
      }
      setHiddenSettledCustomers((old) => keepSame(old, parseCustomerIds(hiddenSettledRaw)));
      setChoices((old) => keepSame(old, listChoices));
      setCachedUser((old) => keepSame(old, user));
      setActiveVaultIdState(vaultId);
      // The scope checks below compare against the in-memory account cache, so
      // record that same value. app_meta.account_id outlives sign-out (it is
      // only overwritten by the next sign-in), and comparing it with the
      // cleared cache hid the add button and blocked opening rows until a
      // relaunch.
      setActiveAccountId(requestedAccount);
      setHasAccountBinding(!!binding);
      setShopModeEnabled(shopRaw === "1");

      // D-ARCHIVED-VAULT-FILTER: helpers in lib/db.ts return the two slices
      // separately. Loading them in parallel keeps the first paint snappy.
      try {
        const [active, deleted] = await Promise.all([listActiveVaults(), listRestorableVaults()]);
        if (!current()) return;
        const prepared = prepareKaataRights(plannedRights.current, [...active, ...deleted].map(v => v.id), requestedAccount);
        plannedRights.current = prepared;
        const pickerVaults = await Promise.all(
          active.map(async (r) => ({
            id: r.id,
            name: r.name,
            currency: r.currency,
            currencies:
              r.id === requestedVault
                ? enabledCurrencies
                : await getEnabledCurrencies(r.id).catch(() => [r.currency]),
            archived: false,
          })),
        );
        if (!current()) return;
        setPickerRights(prepared);
        setVaults((old) => keepSame(old, pickerVaults));
        setArchivedVaults((old) => keepSame(old, deleted));

        // Edge case: if the active vault was just archived (e.g. by a remote
        // event applier between the previous load() and this one), move the
        // active vault to the first surviving non-archived vault, or null
        // it out so the UI prompts "Create a Kaata first".
        if (vaultId && !active.some((v) => v.id === vaultId)) {
          const fallback = active[0]?.id ?? null;
          if (fallback) {
            await setActiveVaultId(fallback);
            if (generation !== loadGeneration.current || getAccountIdSync() !== requestedAccount)
              return;
            setActiveVaultIdState(fallback);
            // This load belongs to the archived kaata. Read every slice for
            // the replacement instead of leaving old customers/groups under
            // its new header or waiting indefinitely on current().
            void load();
            return;
          } else {
            await clearActiveVaultId();
            if (generation !== loadGeneration.current || getAccountIdSync() !== requestedAccount)
              return;
            setActiveVaultIdState(null);
            setAllPeople([]);
            setPeopleScope(null);
            setCustomerGroups([]);
            setGroupByPerson({});
            setCreditByCurrency({});
            setSelf(s ? { ...s, shop_name: null } : s);
            setLoadError(false);
            setLoaded(true);
            return;
          }
        }
      } catch (err) {
        console.warn("[home] vault list load failed", err);
        setVaults([]);
        setArchivedVaults([]);
      }

      // M2 membership chain: one-shot chain-genesis backfill (+ pending
      // witness emission retry) for the active vault. This call site
      // covers local-only installs that never start the sync scheduler
      // (the other kickoff lives in startSyncScheduler). Fire-and-forget;
      // ensureChainBackfill self-guards with an in-session Set keyed by
      // vault, so the useFocusEffect-driven re-loads of this screen are
      // synchronous no-ops after the first call per vault.
      if (vaultId) {
        void import("../lib/trust/backfill")
          .then(({ ensureChainBackfill }) => ensureChainBackfill(vaultId))
          .catch((err) => console.warn("[home] chain backfill kickoff failed", err));
      }

      // Heal any join whose full materialization failed at accept time —
      // IN-SESSION, not just at the next cold start (the scheduler's sweep
      // runs once per session at startup, which is too late for a failure
      // that happens mid-session right after an invite accept). No-op when
      // the pending set is empty (one app_meta read); the minimal seed keeps
      // the kaata visible meanwhile, this completes its history/anchor.
      void import("../lib/vault-api")
        .then(({ retryPendingVaultMaterialize }) => retryPendingVaultMaterialize())
        .catch((err) => console.warn("[home] materialize retry kickoff failed", err));

      // Nothing was read because this kaata may not be shown. Say so with a way to
      // try again: without it the page would say "Loading…" for ever. A restore
      // that is still running loads again by itself.
      setLoadError(!source && !!requestedVault && !creditAlertObservationPaused());
    } catch (err) {
      if (!current()) return;
      console.warn("[home] load failed", err);
      setLoadError(true);
    } finally {
      if (current()) setLoaded(true);
    }
  }, []);
  useEffect(
    () => () => {
      loadGeneration.current++;
    },
    [],
  );

  useFocusEffect(
    useCallback(() => {
      void load();
      const refresh = () => {
        const vaultId = getActiveVaultIdSyncMaybe();
        if (vaultId) void refreshCreditPolicies(vaultId).catch(() => undefined);
      };
      refresh();
      const policies = onCreditPoliciesChanged((vaultId) => {
        if (getActiveVaultIdSyncMaybe() === vaultId) void load();
      });
      const app = subscribeBackgroundCycle(() => {
        void load();
        refresh();
      });
      return () => {
        policies();
        app.remove();
      };
    }, [load, selectedCurrency, liveScope?.epoch]),
  );

  // Live refresh: a mesh/cloud sync that applies events re-runs load(), so a
  // synced tally appears without pull-refresh.
  //
  // Subscribed to EVERY vault, not just the active one. This screen owns the
  // `vaults` array that the switcher renders, which spans all of them — so a
  // kaata renamed on another phone while a DIFFERENT kaata is active changed
  // nothing here under the old active-only filter, and the switcher kept
  // showing the stale name until the screen happened to reload on focus. The
  // data was correct in SQLite the whole time; only this in-memory copy was
  // behind. useLedgerRefresh coalesces a burst into one reload, so widening
  // the filter does not multiply work during a sync.
  // Prepare for Back (including a swipe preview), after the customer's own read.
  // Focus cancels the delay and reads immediately above.
  useLedgerRefresh(null, load, focused || "covered");
  // Sign-in, sign-out and a 401-cleared session change which account this
  // screen is scoped to. Reload so the add button and row taps follow it
  // without waiting for the next focus.
  useEffect(() => onAccountIdentityChanged(() => void load()), [load]);
  // Hidden, shown again or kept in the list on another page, or by a sync.
  useEffect(
    () =>
      onListChoicesChanged(() => {
        const vaultId = getActiveVaultIdSyncMaybe();
        const accountId = getAccountIdSync();
        if (!vaultId) return;
        void readListChoices(vaultId)
          .then((next) => {
            if (
              mounted.current &&
              vaultId === getActiveVaultIdSyncMaybe() &&
              accountId === getAccountIdSync()
            )
              setChoices((old) => keepSame(old, next));
          })
          .catch(() => {});
      }),
    [],
  );

  // D-ACTIVE-VAULT-REACTIVE safety net.
  //
  // The header follows the active row in the picker. The PRIMARY fix
  // for "archive doesn't update the header" is D-POST-ARCHIVE-SWITCH:
  // settings.tsx calls setActiveVaultId(next) immediately after emitting
  // the vault_setting_set archive event, so activeVaultId actually
  // changes, useEffects refire, header re-renders.
  //
  // This effect is the SAFETY NET for the case the primary fix can't
  // reach: a *remote* peer (mesh applier) flips vaults.archived_at on
  // the currently-active vault while this screen is unfocused. When
  // home regains focus, we re-read just that one row's archived_at; if
  // the vault we *think* is active has been archived from under us, we
  // run the same switch-or-redirect path used by D-POST-ARCHIVE-SWITCH.
  useFocusEffect(
    useCallback(() => {
      let cancelled = false;
      if (!activeVaultId) return;
      void (async () => {
        try {
          const archivedAt = await getActiveVaultArchivedAt(activeVaultId);
          if (cancelled) return;
          if (archivedAt == null) return; // still active, common path
          const active = await listActiveVaults();
          if (cancelled) return;
          const fallback = active[0]?.id ?? null;
          if (fallback) {
            await setActiveVaultId(fallback);
            setActiveVaultIdState(fallback);
            // Re-run the full load so people/self/etc reflect the new
            // vault. Without this the lists below the header stay
            // pinned to the just-archived vault's data until the next
            // user-initiated refresh.
            void load();
          } else {
            // No surviving non-archived vault → push to /vault/new so
            // the user can't keep adding entries to a dead vault.
            setActiveVaultIdState(null);
            router.replace("/vault/new");
          }
        } catch (err) {
          if (__DEV__) {
            console.warn("[home] active-vault archived-at check failed", err);
          }
        }
      })();
      return () => {
        cancelled = true;
      };
    }, [activeVaultId, load, router]),
  );

  // A sync notification or /profile link selects the tab once the book is ready.
  useEffect(() => {
    if (
      searchPage ||
      (params.menu !== "sync" && params.menu !== "profile") ||
      !focused ||
      !loaded ||
      activeAccountId !== getAccountIdSync() ||
      activeVaultId !== getActiveVaultIdSyncMaybe()
    )
      return;
    router.setParams({ menu: undefined });
    closeSelection();
    setCustomerQuery("");
    setFiltersExpanded(false);
    setTab("profile");
  }, [
    searchPage,
    params.menu,
    focused,
    loaded,
    activeAccountId,
    activeVaultId,
    router,
    closeSelection,
  ]);

  // Keep the tab mounted under its children, but pause background status reads.
  const profileFocused = tab === "profile" && focused && !signOutConfirm && !signingOut;
  useEffect(() => {
    if (!profileFocused) {
      setMeshActivePeers(0);
      return;
    }
    let unsub: (() => void) | null = null;
    let cancelled = false;
    void (async () => {
      try {
        const mesh = await import("../lib/mesh");
        if (cancelled) return;
        unsub =
          mesh.onShopModeStatusChange?.((s) => {
            if (!cancelled) setMeshActivePeers(s.activePeers);
          }) ?? null;
        // Seed initial value from the synchronous snapshot.
        const snap = mesh.getShopModeStatus?.();
        if (snap) setMeshActivePeers(snap.activePeers);
      } catch (err) {
        if (__DEV__) console.warn("[home] mesh status subscribe failed", err);
      }
    })();
    return () => {
      cancelled = true;
      if (unsub) unsub();
    };
  }, [profileFocused]);

  useFocusEffect(
    useCallback(() => {
      const sub = BackHandler.addEventListener("hardwareBackPress", () => {
        // The popup's own listener consumes Back; never exit behind it.
        const interaction = homeInteraction.current;
        if (interaction.filtersExpanded) return false;
        if (interaction.confirming || selectionBusyRef.current) return true;
        if (interaction.searchOpen || Keyboard.isVisible()) {
          dismissKeyboard();
        } else if (interaction.selecting) {
          closeSelection();
        } else if (tabRef.current === "search") {
          // Let the navigator pop the native Search screen when the keyboard and overlays are gone.
          return false;
        } else if (tabRef.current !== "home") {
          setTab(tabRef.current === "notifications" ? inboxReturn.current : "home");
          setCustomerQuery("");
        } else {
          const now = Date.now();
          if (now - lastBackPressRef.current < 2000) return false;
          lastBackPressRef.current = now;
          toast.push(t("home.exit.hint"), "info");
          return true;
        }
        lastBackPressRef.current = 0;
        return true;
      });
      return () => sub.remove();
    }, [closeSelection, dismissKeyboard, toast]),
  );

  // Search, balance direction, groups and sort share the list; totals keep the full book snapshot.
  const currentPeopleScope =
    belongsToOpenKaata(rowOwner) &&
    peopleScope?.vaultId === getActiveVaultIdSyncMaybe() &&
    peopleScope?.accountId === getAccountIdSync() &&
    peopleScope?.currency === selectedCurrency &&
    selectedCurrency === getCurrentCurrencyCode();
  // Re-check permissions when a deferred action resumes after a role change.
  const availableActions = {
    useCase,
    canCreate,
    canManageGroups,
    canAccessTransactions,
    fullBook,
    canSearchAcross,
    multipleBooks,
  };
  const actions = useRef(availableActions);
  actions.current = availableActions;
  const customerDirectory = currentPeopleScope ? allPeople : EMPTY_PEOPLE;
  // A currency filter shows a part of somebody's account. What is asked, removed or
  // handed to the next page is always the whole customer.
  const directoryRef = useRef(customerDirectory);
  directoryRef.current = customerDirectory;
  const wholePerson = useCallback(
    (person: PersonWithBalance) =>
      directoryRef.current.find((row) => row.id === person.id) ?? person,
    [],
  );
  const ledgerPeople = useMemo(
    () => customerDirectory.filter(hasCustomerLedgerActivity),
    [customerDirectory],
  );
  const ledgerIds = useMemo(() => new Set(ledgerPeople.map((p) => p.id)), [ledgerPeople]);
  // The search lists everybody, also customers nothing was written about, and they can
  // be selected there: that is where several added by mistake are found.
  const visibleAllPeople = searching ? customerDirectory : ledgerPeople;
  const filterCurrencies = currentPeopleScope
    ? (peopleScope?.currencies ?? EMPTY_CURRENCIES)
    : EMPTY_CURRENCIES;
  const currencyFilter = useMemo(
    () => availableCustomerCurrencyFilter(savedListPreference.currency, filterCurrencies),
    [savedListPreference.currency, filterCurrencies],
  );
  const selectedFilterCurrencies = useMemo(
    () => selectedCustomerCurrencyCodes(currencyFilter),
    [currencyFilter],
  );
  const allCurrencyAmountSortAvailable = useMemo(
    () =>
      new Set(
        visibleAllPeople.flatMap((person) =>
          personCurrencyRows(person).map((row) => row.currency ?? selectedCurrency),
        ),
      ).size <= 1,
    [visibleAllPeople, selectedCurrency],
  );
  const amountSortAvailable =
    selectedFilterCurrencies.length === 1 ||
    (selectedFilterCurrencies.length === 0 && allCurrencyAmountSortAvailable);
  // A saved amount sort can outlive a book's first additional currency. Use a
  // valid order immediately, without comparing unlike amounts or saving on load.
  const listPreference = useMemo<CustomerListPreference>(() => {
    const { currency: _savedCurrency, ...allCurrenciesPreference } = savedListPreference;
    const preference = currencyFilter
      ? { ...savedListPreference, currency: currencyFilter }
      : savedListPreference.currency === undefined
        ? savedListPreference
        : allCurrenciesPreference;
    return !amountSortAvailable &&
      (preference.sort === "amount_desc" || preference.sort === "amount_asc")
      ? { ...preference, sort: DEFAULT_CUSTOMER_LIST.sort }
      : preference;
  }, [savedListPreference, currencyFilter, amountSortAvailable]);
  const invitationDeadlines = useMemo(
    () => customerInvitationDeadlines(visibleAllPeople),
    [visibleAllPeople],
  );
  const invitationNow = useInvitationTime(invitationDeadlines);
  const inviteHints = useMemo(() => {
    const hints = new Map<string, string>();
    for (const person of visibleAllPeople) {
      const hint = customerInvitationHint(person, invitationNow, t, getCurrencyLabel);
      if (hint) hints.set(person.id, hint);
    }
    return hints;
  }, [visibleAllPeople, invitationNow, locale]);
  const sharedStatusByPerson = useMemo(
    () =>
      Object.fromEntries(
        visibleAllPeople.map((person) => [
          person.id,
          personSharedAccountStatus(person, invitationNow),
        ]),
      ),
    [visibleAllPeople, invitationNow],
  );
  const creditByPerson = useMemo<Record<string, CreditStatus>>(
    () =>
      Object.fromEntries(
        visibleAllPeople.map((person) => {
          const statuses = selectedFilterCurrencies.length
            ? selectedFilterCurrencies.map((code) => creditByCurrency[code]?.[person.id] ?? "none")
            : Object.values(creditByCurrency).map((statuses) => statuses[person.id] ?? "none");
          return [
            person.id,
            statuses.includes("over") ? "over" : statuses.includes("near") ? "near" : "none",
          ];
        }),
      ),
    [visibleAllPeople, creditByCurrency, selectedFilterCurrencies],
  );
  const searchMatches = useMemo(
    () =>
      localQuery.trim()
        ? searchCustomerMatches(splitSearchQuery(localQuery), visibleAllPeople)
        : { people: visibleAllPeople, relevanceById: EMPTY_SEARCH_RELEVANCE },
    [visibleAllPeople, localQuery],
  );
  const homePeople = useMemo(
    () =>
      selectSearchCustomers(
        searchMatches.people,
        listPreference,
        groupByPerson,
        locale,
        searchMatches.relevanceById,
      ),
    [searchMatches, listPreference, groupByPerson, locale],
  );
  // Compute ambiguity across the whole Kaata, even when one namesake is
  // settled or hidden by a filter. Never use the name as an account key.
  const namesakeIds = useMemo(() => {
    const firstByName = new Map<string, string>();
    const ids = new Set<string>();
    for (const person of customerDirectory) {
      const name = normalize(person.name);
      const first = firstByName.get(name);
      if (first) {
        ids.add(first);
        ids.add(person.id);
      } else firstByName.set(name, person.id);
    }
    return ids;
  }, [customerDirectory]);
  const codes = useMemo(() => namesakeCodes(customerDirectory), [customerDirectory]);
  const actionName = (person: PersonWithBalance) =>
    namesakeIds.has(person.id) ? `${person.name} · ${customerReference(person, codes)}` : person.name;
  // A saved balance/group filter can hide an empty account even on an exact
  // phone match. Keep an identity-only shortcut outside the filtered ledger.
  // Names can match more than one customer and never prevent a separate add.
  const { savedPhone, shortcuts, shownCustomers } = useMemo(() => {
    const query = normalize(localQuery);
    if (!query || selectionMode)
      return { savedPhone: false, shortcuts: EMPTY_PEOPLE, shownCustomers: homePeople };
    const phone = splitSearchQuery(localQuery).phoneDigits
      ? normalizePhone(localQuery, getCurrentDefaultCountryCode())
      : null;
    const exactPhone = phone ? visibleAllPeople.filter((p) => p.phone === phone) : [];
    const savedPhone = exactPhone.length > 0;
    const exact = savedPhone
      ? exactPhone
      : searchMatches.people.filter(
          (p) => (!ledgerIds.has(p.id) || inviteHints.has(p.id)) && normalize(p.name) === query,
        );
    const shown = new Set(homePeople.map((p) => p.id));
    const shortcuts = exact.filter((p) => !shown.has(p.id));
    return {
      savedPhone,
      shortcuts,
      shownCustomers: shortcuts.length ? [...homePeople, ...shortcuts] : homePeople,
    };
  }, [
    localQuery,
    selectionMode,
    visibleAllPeople,
    searchMatches,
    homePeople,
    ledgerIds,
    inviteHints,
  ]);
  const canSelect = canEditPerson && currentPeopleScope;
  const canPin = currentVaultScope && currentPeopleScope && customerPins !== null;
  const pinnedPersonIds = canPin ? customerPins : EMPTY_PERSON_IDS;
  const selecting = selectionMode && canSelect;
  const peopleSearch = usePeopleSearch(
    localQuery,
    searching && !allKaatas && currentPeopleScope && !selecting,
    {
      allowPreview: true,
      customers: shownCustomers,
    },
  );
  const canSelectRef = useRef(canSelect);
  canSelectRef.current = canSelect;
  const selectedIds = useMemo(() => {
    const available = new Set(visibleAllPeople.map((person) => person.id));
    return new Set(selectedPersonIds.filter((id) => available.has(id)));
  }, [selectedPersonIds, visibleAllPeople]);
  const settledCustomerIds = useMemo(
    () => new Set(visibleAllPeople.filter(isSettledCustomer).map((person) => person.id)),
    [visibleAllPeople],
  );
  // A search for somebody finds them wherever they are. Without one, the customers
  // that were put away wait in their own fold at the end.
  const { shownHomePeople, hiddenHomePeople } = useMemo(() => {
    if (localQuery.trim() || (!choices.hidden.size && !hiddenSettledCustomers.size))
      return { shownHomePeople: homePeople, hiddenHomePeople: EMPTY_PEOPLE };
    const away = homePeople.filter(
      (person) =>
        choices.hidden.has(person.id) ||
        // Put away while settled: with new money they are back by themselves.
        (hiddenSettledCustomers.has(person.id) &&
          settledCustomerIds.has(person.id) &&
          !pinnedPersonIds.has(person.id) &&
          !choices.keep.has(person.id)),
    );
    if (!away.length) return { shownHomePeople: homePeople, hiddenHomePeople: EMPTY_PEOPLE };
    const ids = new Set(away.map((person) => person.id));
    return {
      shownHomePeople: homePeople.filter((person) => !ids.has(person.id)),
      hiddenHomePeople: away,
    };
  }, [homePeople, localQuery, choices, hiddenSettledCustomers, settledCustomerIds, pinnedPersonIds]);
  const { activeHomePeople, settledHomePeople } = useMemo(
    () =>
      homeCustomerSections(
        shownHomePeople,
        pinnedPersonIds,
        settledCustomerIds,
        undefined,
        choices.keep,
      ),
    [shownHomePeople, pinnedPersonIds, settledCustomerIds, choices.keep],
  );
  const settledViewScope = JSON.stringify([
    activeAccountId,
    activeVaultId,
    selectedCurrency,
    customerQuery.trim(),
  ]);
  const settledViewOwner = useRef({ scope: settledViewScope, epoch: 0 });
  if (settledViewOwner.current.scope !== settledViewScope)
    settledViewOwner.current = {
      scope: settledViewScope,
      epoch: settledViewOwner.current.epoch + 1,
    };
  const settledViewEpoch = settledViewOwner.current.epoch;
  const [settledDisclosure, setSettledDisclosure] = useState({ epoch: -1, expanded: false });
  const settledExpanded =
    (settledDisclosure.epoch === settledViewEpoch
      ? settledDisclosure.expanded
      : customerQuery.trim().length > 0) ||
    (selecting && settledHomePeople.some((person) => selectedIds.has(person.id)));
  const [hiddenDisclosure, setHiddenDisclosure] = useState({ epoch: -1, expanded: false });
  const hiddenExpanded =
    hiddenDisclosure.epoch === settledViewEpoch && hiddenDisclosure.expanded;
  const [showingId, setShowingId] = useState<string | null>(null);
  const visibleHomePeople = useMemo(
    () => (settledExpanded ? [...activeHomePeople, ...settledHomePeople] : activeHomePeople),
    [activeHomePeople, settledHomePeople, settledExpanded],
  );
  const rowLayout = useMemo(
    () => ({ header: 0, heights: new Map<string, number>() }),
    [activeVaultId, activeAccountId, liveScope?.epoch, selectedCurrency],
  );
  const selectablePeople = visibleHomePeople;
  const selectableIds = useMemo(
    () => new Set(selectablePeople.map((person) => person.id)),
    [selectablePeople],
  );
  // The list already carries each account's totals from the same local read.
  // Selecting only adds those cached amounts; the count and figures change together.
  const financialSummary = useMemo(
    () =>
      selectedPeopleByCurrency(
        visibleAllPeople.filter((person) => selectedIds.has(person.id)),
        selectedCurrency,
      ),
    [visibleAllPeople, selectedIds],
  );
  const selectedIdsRef = useRef(selectedIds);
  selectedIdsRef.current = selectedIds;
  useEffect(() => {
    // Selection belongs to one account and kaata, including a restored session.
    selectionGeneration.current++;
    setSelectionMode(false);
    setSelectedPersonIds([]);
    setConfirmRemoveIds(null);
    setSelectionPrompt(null);
    setSinglePrompt(null);
    setSheetFor(null);
  }, [activeVaultId, activeAccountId, liveScope?.epoch, canSelect, selectedCurrency]);
  useEffect(() => {
    setSearchFocused(false);
    setKeyboardShown(false);
    searchInputRef.current?.blur();
  }, [activeVaultId, activeAccountId, selectedCurrency]);
  useEffect(() => {
    const available = new Set(visibleAllPeople.map((person) => person.id));
    setConfirmDeleteFor((target) => (target && available.has(target.id) ? target : null));
    setSelectedPersonIds((ids) => {
      const next = ids.filter((id) => available.has(id));
      return next.length === ids.length ? ids : next;
    });
    if (confirmingIdsRef.current?.some(id => !available.has(id))) {
      selectionConfirmationVersion.current++;
      setConfirmRemoveIds(null);
    }
  }, [visibleAllPeople]);
  useEffect(() => {
    if (confirmingIdsRef.current?.some(id => !selectableIds.has(id))) {
      selectionConfirmationVersion.current++;
      setConfirmRemoveIds(null);
    }
  }, [selectableIds]);
  useFocusEffect(
    useCallback(() => {
      friendsOpening.current = false;
      dismissingSearchKeyboard.current = false;
      selectionOwnerActive.current = true;
      return () => {
        setKeyboardShown(false);
        setSearchFocused(false);
        searchInputRef.current?.blur();
        selectionOwnerActive.current = false;
        setSheetFor(null);
        showMissingBooks(null);
        homeGeneration.current++;
        setFiltersExpanded(false);
        filterMeasureVersion.current++;
        selectionGeneration.current++;
        setSelectionMode(false);
        setSelectedPersonIds([]);
        setConfirmRemoveIds(null);
      };
    }, [showMissingBooks]),
  );
  const startSelection = useCallback(
    (person?: PersonWithBalance) => {
      if (
        !mounted.current ||
        !selectionOwnerActive.current ||
        !canSelectRef.current ||
        selectionBusyRef.current ||
        activeVaultId !== getActiveVaultIdSyncMaybe() ||
        activeAccountId !== getAccountIdSync()
      )
        return;
      if (!isCurrentHome() || homeInteraction.current.confirming) return;
      // In the search also those without a tally: that is where several who were added by
      // mistake are taken off the list together.
      if (person && !homeInteraction.current.people.has(person.id)) return;
      dismissKeyboard();
      selectionGeneration.current++;
      setSelectedPersonIds(
        person && visibleAllPeople.some((row) => row.id === person.id) ? [person.id] : [],
      );
      setSelectionMode(true);
      Haptics.selectionAsync().catch(() => undefined);
    },
    [
      dismissKeyboard,
      visibleAllPeople,
      activeVaultId,
      activeAccountId,
      homeRequest,
      liveScope?.epoch,
      selectedCurrency,
    ],
  );
  const pendingRemoval = useRef<{
    owner: NonNullable<typeof rowOwner>;
    ids: Set<string>;
    announce: () => void;
  } | null>(null);
  // The Undo clock starts only after the updated list has reached the screen.
  useEffect(() => {
    const pending = pendingRemoval.current;
    if (!pending) return;
    if (!belongsToOpenKaata(pending.owner) || loadError) {
      pendingRemoval.current = null;
      return;
    }
    if (
      !currentPeopleScope ||
      !amountsCurrent ||
      confirmRemoveIds ||
      visibleHomePeople.some((person) => pending.ids.has(person.id))
    ) return;
    pendingRemoval.current = null;
    pending.announce();
  }, [currentPeopleScope, amountsCurrent, confirmRemoveIds, visibleHomePeople, loadError, liveScope]);
  const removeSelected = async (asked: boolean) => {
    if (selectionBusyRef.current || !canSelectRef.current) return;
    const chosen = asked ? (confirmRemoveIds ?? []) : [...selectedIdsRef.current];
    const people = visibleAllPeople.filter(
      (person) => chosen.includes(person.id) && selectedIdsRef.current.has(person.id),
    );
    if (!people.length || !rowOwner || (asked && !selectionPrompt)) return;
    const vaultId = activeVaultId;
    const accountId = activeAccountId;
    if (!vaultId) return;
    const generation = selectionGeneration.current;
    const current = () =>
      mounted.current &&
      canSelectRef.current &&
      generation === selectionGeneration.current &&
      getActiveVaultIdSyncMaybe() === vaultId &&
      getAccountIdSync() === accountId &&
      getCurrentCurrencyCode() === selectedCurrency;
    if (!current()) return;
    selectionBusyRef.current = true;
    setSelectionBusy(true);
    try {
      const result = await removeReviewed(people, rowOwner, {
        prompt: asked ? selectionPrompt : null,
        current,
        afterList: (announce) => {
          pendingRemoval.current = { owner: rowOwner, ids: new Set(chosen), announce };
        },
        // After Undo the page may be another one. Home reads again by itself then.
        onChanged: () => {
          if (mounted.current) void load();
        },
      });
      if (!current()) return;
      if (result.prompt) {
        setSelectionPrompt(result.prompt);
        selectionConfirmationVersion.current++;
        setConfirmRemoveIds(people.map((person) => person.id));
        return;
      }
      setConfirmRemoveIds(null);
      setSelectedPersonIds(result.left);
      if (!result.left.length) setSelectionMode(false);
      if (result.problem) toast.push(result.problem, "error");
      await load();
    } finally {
      selectionBusyRef.current = false;
      if (mounted.current) setSelectionBusy(false);
    }
  };
  // Read the live scope when a retained row callback eventually runs.
  const homePeopleById = useMemo(
    () => new Map(visibleHomePeople.map((person) => [person.id, person])),
    [visibleHomePeople],
  );
  const effectiveGroup = useMemo(
    () => availableCustomerGroupFilter(listPreference.group, customerGroups),
    [listPreference.group, customerGroups],
  );
  useEffect(() => {
    if (JSON.stringify(listPreference.group) !== JSON.stringify(effectiveGroup))
      setListPreference((p) => ({ ...p, group: effectiveGroup }));
  }, [effectiveGroup, listPreference.group]);
  const balanceFilter = listPreference.direction ?? "all";
  const listFiltered = !!currencyFilter || balanceFilter !== "all" || effectiveGroup !== "all";
  const listCustomized = listFiltered || listPreference.sort !== DEFAULT_CUSTOMER_LIST.sort;
  // Keep selected group names beside the list they filter.
  const groupFilterLabel = useMemo(() => {
    if (effectiveGroup === "all") return null;
    if (effectiveGroup === "ungrouped") return t("groups.ungrouped");
    const names = selectedCustomerGroupIds(effectiveGroup)
      .map((id) => customerGroups.find((group) => group.id === id)?.name)
      .filter((name): name is string => !!name);
    return names.length ? names.join(locale !== "en" ? "، " : ", ") : null;
  }, [effectiveGroup, customerGroups, locale]);
  const groupFilterCount =
    effectiveGroup === "all" || effectiveGroup === "ungrouped"
      ? 1
      : selectedCustomerGroupIds(effectiveGroup).length;
  // A new order starts at its top; otherwise the first rows of a re-sorted
  // long list are scrolled off-screen.
  const homeScrollRef = useRef<ScrollViewInstance>(null);
  const summaryScopeKey = JSON.stringify([activeAccountId, activeVaultId, liveScope?.epoch]);
  // A hidden page doesn't hear that the language changed, so it is built again.
  const keptScope = `${locale}:${summaryScopeKey}`;
  const homeScrollScope = JSON.stringify([activeAccountId, activeVaultId, selectedCurrency]);
  const homeScrollPositions = useRef({
    scope: homeScrollScope,
    home: { offset: 0 },
    search: { offset: 0 },
  });
  if (homeScrollPositions.current.scope !== homeScrollScope)
    homeScrollPositions.current = {
      scope: homeScrollScope,
      home: { offset: 0 },
      search: { offset: 0 },
    };
  // Retained callbacks write their own scope's record, including account ABA.
  const homeScrollPosition = searching
    ? homeScrollPositions.current.search
    : homeScrollPositions.current.home;
  const listOrderKey = `${listPreference.sort}|${balanceFilter}|${JSON.stringify(currencyFilter ?? "all")}|${JSON.stringify(effectiveGroup)}`;
  const shownListOrderKey = useRef(listOrderKey);
  useEffect(() => {
    if (shownListOrderKey.current === listOrderKey) return;
    shownListOrderKey.current = listOrderKey;
    homeScrollPositions.current.home.offset = 0;
    homeScrollPositions.current.search.offset = 0;
    homeScrollRef.current?.scrollTo({ y: 0, animated: false });
  }, [listOrderKey]);
  useEffect(() => {
    if (searching) homeScrollRef.current?.scrollTo({ y: 0, animated: false });
  }, [customerQuery, searching]);
  const isHomeScopeCurrent = () =>
    mounted.current &&
    selectionOwnerActive.current &&
    homeGeneration.current === homeRequest &&
    activeVaultId === getActiveVaultIdSyncMaybe() &&
    activeAccountId === getAccountIdSync() &&
    selectedCurrency === getCurrentCurrencyCode();
  const isCurrentHome = () =>
    belongsToOpenKaata(liveScope) &&
    isHomeScopeCurrent() &&
    homeInteraction.current.scoped &&
    (tabRef.current === "home" || tabRef.current === "search");
  const refreshHome = async (offer?: MissingVaultOffer) => {
    if (
      !isHomeScopeCurrent() ||
      refreshOwner.current === homeRequest ||
      selectionBusyRef.current ||
      homeInteraction.current.confirming ||
      homeInteraction.current.selecting
    )
      return;
    refreshOwner.current = homeRequest;
    setRefreshingHome(homeRequest);
    // Check account access independently so a slow billing service never
    // delays local ledger updates or the end of the refresh animation.
    if (getSessionAccountIdSync()) void refreshPro();
    try {
      if (offer) {
        await offer.queue();
        if (!isHomeScopeCurrent()) return;
      }
      // Local-only users can still reload their ledger without a cloud request.
      const result = getSessionAccountIdSync()
        ? await syncActiveVaultNow()
        : activeAccountId
          ? "signedOut"
          : "local";
      if (!isHomeScopeCurrent()) return;
      await load();
      if (!isHomeScopeCurrent()) return;
      if (typeof result === "object" && result.offer.accountId === getSessionAccountIdSync()) {
        showMissingBooks(result.offer);
      }
      const status = typeof result === "object" ? result.status : result;
      if (status === "offline") toast.push(t("menu.sync.offline"), "info");
      if (status === "signedOut") toast.push(t("home.refreshSignedOut"), "info");
      if (status === "pending") toast.push(t("home.refreshPending"), "info");
      if (status === "failed") toast.push(t("common.refreshFailed"), "error");
    } catch {
      if (isHomeScopeCurrent()) toast.push(t("common.refreshFailed"), "error");
    } finally {
      // A late request must never dismiss a different account's spinner.
      if (refreshOwner.current === homeRequest) {
        refreshOwner.current = null;
        if (mounted.current) setRefreshingHome(null);
      }
    }
  };
  const refreshControl = (
    <RefreshControl
      refreshing={refreshingHome === homeRequest}
      onRefresh={() => refreshHome()}
      enabled={!selecting && !selectionBusy}
      colors={[colors.textEmphasis]}
      tintColor={colors.textEmphasis}
    />
  );
  const changeListPreference = (preference: CustomerListPreference) => {
    if (!isCurrentHome() || selectionBusyRef.current || homeInteraction.current.confirming) return;
    const currency = availableCustomerCurrencyFilter(preference.currency, filterCurrencies);
    const currencyCount = selectedCustomerCurrencyCodes(currency).length;
    const { currency: _requestedCurrency, ...allCurrenciesPreference } = preference;
    preference = currency ? { ...preference, currency } : allCurrenciesPreference;
    if (
      (currencyCount > 1 || (currencyCount === 0 && !allCurrencyAmountSortAvailable)) &&
      (preference.sort === "amount_desc" || preference.sort === "amount_asc")
    )
      preference = { ...preference, sort: DEFAULT_CUSTOMER_LIST.sort };
    preferenceVersion.current++;
    setListPreference(preference);
    void setAppMeta(
      `customer_home:${activeAccountId ?? "local"}:${activeVaultId}`,
      JSON.stringify(preference),
    ).catch(() => {
      if (isCurrentHome()) toast.push(t("entry.saveFailed"), "error");
    });
    return preference;
  };
  const homeInteraction = useRef({
    people: homePeopleById,
    shortcuts,
    ledgerIds,
    canTransfer,
    customerPins,
    selecting,
    allKaatas,
    selectableIds,
    scoped: currentPeopleScope && currentVaultScope,
    confirming: confirmRemoveIds !== null,
    searchOpen: keyboardLayoutShown,
    filtersExpanded,
    canClearFilters: customerQuery.trim().length > 0 || listFiltered,
  });
  homeInteraction.current = {
    people: homePeopleById,
    shortcuts,
    ledgerIds,
    canTransfer,
    customerPins,
    selecting,
    allKaatas,
    selectableIds,
    scoped: currentPeopleScope && currentVaultScope,
    confirming: confirmRemoveIds !== null,
    searchOpen: keyboardLayoutShown,
    filtersExpanded,
    canClearFilters: customerQuery.trim().length > 0 || listFiltered,
  };

  const directionContextKey = JSON.stringify([
    activeAccountId,
    activeVaultId,
    selectedCurrency,
    homeRequest,
  ]);
  const normalCustomerList =
    currentPeopleScope && currentVaultScope && !selecting && !selectionBusy;
  const directionControlsEnabled =
    normalCustomerList &&
    !filtersExpanded &&
    !vaultPickerVisible &&
    !sheetFor &&
    !confirmDeleteFor &&
    !confirmRemoveIds &&
    !batteryDialogOpen &&
    !oemDialogOpen &&
    !bleSettingsDialogOpen;
  const showHomeExtras =
    tab === "home" &&
    normalCustomerList &&
    !loadError &&
    !filtersExpanded &&
    !keyboardLayoutShown &&
    !searchFocused &&
    !customerQuery.trim();
  const sponsorshipInteractive =
    tab === "home" && directionControlsEnabled && !notificationDropdownVisible;
  const homeReady = loaded && !loadError && !!self && currentVaultScope && caps.resolved;
  // Signed-out phones need this line most: nothing new leaves them. It comes
  // together with the list and doesn't wait for permissions it never uses.
  const showSafety =
    !!self && currentVaultScope && currentPeopleScope && visibleAllPeople.length > 0;
  const canOfferPersonalBackup =
    (Platform.OS === "android" || Platform.OS === "ios") &&
    homeReady &&
    activeAccountId === sessionAccountId;
  const showPersonalBackupOffer =
    showHomeExtras && directionControlsEnabled && !signOutConfirm && !signingOut;
  const hasSelf = !!self;
  const homeContext = useMemo(() => {
    if (!loaded || !hasSelf || !currentPeopleScope || !currentVaultScope) return null;
    try {
      return {
        installId: getInstallIdSync(),
        accountId: activeAccountId,
        vaultId: activeVaultId,
      };
    } catch {
      return null;
    }
  }, [loaded, hasSelf, currentPeopleScope, currentVaultScope, activeAccountId, activeVaultId]);
  // A signed-out phone keeps its account link but asks for ads as a guest.
  const adContext = useMemo(
    () => (homeContext && boundWithoutSession ? { ...homeContext, accountId: null } : homeContext),
    [homeContext, boundWithoutSession],
  );
  // Dock tabs share this root screen. Keep its approved placement warm
  // instead of starting a network request every time the user returns Home.
  // Behind another screen the ads stay where they are; the hook asks again on
  // the way back.
  const sponsorContext =
    !searchPage &&
    !forceUpdate &&
    !loadError &&
    !signingOut &&
    (boundWithoutSession || activeAccountId === sessionAccountId)
      ? adContext
      : null;
  const {
    placement: sponsorship,
    knownSlides,
    validated: sponsorshipValidated,
    cut: sponsorCut,
    seenBanners,
    confirm: confirmSponsorship,
  } = useSponsorPlacement(locale, sponsorContext, gold.active);
  const sponsorSlides = sponsorship?.banner.slides ?? [];
  const [listRest] = useState(createListRest);
  const cancelStoreReview = useStoreReviewPrompt({
    context: homeContext,
    ready:
      tab === "home" &&
      directionControlsEnabled &&
      !forceUpdate &&
      !loadError &&
      !notificationDropdownVisible &&
      !keyboardLayoutShown &&
      !searchFocused &&
      customerQuery.trim().length === 0,
  });
  const directionInteraction = useRef({
    contextKey: directionContextKey,
    enabled: directionControlsEnabled,
    preference: listPreference,
    currencies: filterCurrencies,
    changePreference: changeListPreference,
  });
  directionInteraction.current = {
    contextKey: directionContextKey,
    enabled: directionControlsEnabled,
    preference: listPreference,
    currencies: filterCurrencies,
    changePreference: changeListPreference,
  };
  const changeBalanceDirection = (direction: CustomerBalanceFilter, currency?: string) => {
    const current = directionInteraction.current;
    if (
      !isCurrentHome() ||
      tabRef.current !== "home" ||
      current.contextKey !== directionContextKey ||
      !current.enabled ||
      selectionBusyRef.current ||
      filtersExpandedRef.current ||
      (currency !== undefined && !current.currencies.includes(currency))
    )
      return;
    const selected = selectedCustomerCurrencyCodes(current.preference.currency);
    const currencyScoped = currency !== undefined && current.currencies.length > 1;
    const sameCard =
      currency !== undefined &&
      (current.preference.direction ?? "all") === direction &&
      (!currencyScoped || (selected.length === 1 && selected[0] === currency));
    const nextDirection = sameCard ? "all" : direction;
    const nextCurrency = currencyScoped && !sameCard ? currency : undefined;
    if (
      (current.preference.direction ?? "all") === nextDirection &&
      selected.length === (nextCurrency ? 1 : 0) &&
      (!nextCurrency || selected[0] === nextCurrency)
    )
      return;
    cancelStoreReview();
    // Card taps select one denomination; list swipes select the side across
    // currencies. Keep the latest query, group and compatible sort choices.
    const { currency: _previousCurrency, ...rest } = current.preference;
    const preference = {
      ...rest,
      direction: nextDirection,
      ...(nextCurrency ? { currency: nextCurrency } : {}),
    };
    const applied = current.changePreference(preference);
    if (!applied) return;
    current.preference = applied;
    if (homeInteraction.current.searchOpen) dismissKeyboard();
    void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Soft).catch(() => undefined);
  };
  const changeSwipedDirection = (direction: CustomerBalanceFilter) => {
    if (homeInteraction.current.searchOpen) return;
    changeBalanceDirection(direction);
  };

  const updateFilterAnchor = useCallback(() => {
    const surface = overlaySurfaceRef.current;
    const trigger = filterTriggerRef.current;
    if (
      !filtersExpandedRef.current ||
      !isCurrentHome() ||
      !surface?.measureInWindow ||
      !trigger?.measureInWindow
    )
      return;
    const request = ++filterMeasureVersion.current;
    surface.measureInWindow((surfaceX, surfaceY, width, height) => {
      trigger.measureInWindow((x, y, triggerWidth, triggerHeight) => {
        if (
          !filtersExpandedRef.current ||
          !isCurrentHome() ||
          request !== filterMeasureVersion.current ||
          overlaySurfaceRef.current !== surface ||
          filterTriggerRef.current !== trigger
        )
          return;
        setFilterViewport((previous) =>
          previous.width === width &&
          previous.height === height &&
          previous.topInset === (insets.top ?? 0) &&
          previous.bottomInset === (insets.bottom ?? 0)
            ? previous
            : { width, height, topInset: insets.top ?? 0, bottomInset: insets.bottom ?? 0 },
        );
        const anchor = {
          x: x - surfaceX,
          y: y - surfaceY,
          width: triggerWidth,
          height: triggerHeight,
        };
        setFilterAnchor((previous) =>
          previous?.x === anchor.x &&
          previous.y === anchor.y &&
          previous.width === anchor.width &&
          previous.height === anchor.height
            ? previous
            : anchor,
        );
      });
    });
  }, [activeAccountId, activeVaultId, homeRequest, selectedCurrency, insets.top, insets.bottom]);
  useLayoutEffect(() => {
    // Opening measures after the expanded state commits. Closing invalidates
    // in-flight native measurements so hidden filters cannot repaint Home.
    filterMeasureVersion.current++;
    if (!filtersExpanded) {
      setFilterAnchor(null);
      return;
    }
    updateFilterAnchor();
  }, [keyboardLayoutShown, filtersExpanded, updateFilterAnchor]);
  useEffect(() => {
    let alive = true;
    const current = () => alive && isHomeScopeCurrent();
    const syncLayout = (shown: boolean) => {
      if (!current()) return;
      setKeyboardShown(shown);
      // A delayed native show event must not restore search underneath filters.
      if (shown && filtersExpandedRef.current) dismissKeyboard();
    };
    const finishHide = () => {
      if (!current()) return;
      // A completed old dismissal may arrive after native focus has restarted,
      // before its onFocus or will-show events reach JavaScript.
      const stillFocused = searchInputRef.current?.isFocused();
      const requestedDismissal = dismissingSearchKeyboard.current;
      dismissingSearchKeyboard.current = false;
      if (stillFocused && (Platform.OS === "ios" || requestedDismissal)) return;
      // Android may handle Back in the keyboard before Home sees the press.
      // Release its input focus while keeping the query and results visible.
      lastBackPressRef.current = 0;
      searchInputRef.current?.blur();
      setSearchFocused(false);
      setKeyboardShown(false);
      if (filtersExpandedRef.current) updateFilterAnchor();
    };
    const show = Keyboard.addListener(
      Platform.OS === "ios" ? "keyboardWillShow" : "keyboardDidShow",
      () => syncLayout(true),
    );
    const hide = Keyboard.addListener(
      Platform.OS === "ios" ? "keyboardWillHide" : "keyboardDidHide",
      () => {
        if (Platform.OS === "ios") syncLayout(false);
        else finishHide();
      },
    );
    // An interactive iOS dismissal may be cancelled after its will-hide event.
    const finishShow =
      Platform.OS === "ios"
        ? Keyboard.addListener("keyboardDidShow", () => syncLayout(true))
        : null;
    const didHide =
      Platform.OS === "ios" ? Keyboard.addListener("keyboardDidHide", finishHide) : null;
    return () => {
      alive = false;
      show.remove();
      hide.remove();
      finishShow?.remove();
      didHide?.remove();
    };
  }, [
    activeAccountId,
    activeVaultId,
    homeRequest,
    selectedCurrency,
    dismissKeyboard,
    updateFilterAnchor,
  ]);
  const visibleBalances =
    amountsKnown && summarySnapshot?.vaultId === getActiveVaultIdSyncMaybe() &&
    summarySnapshot?.accountId === getAccountIdSync()
      ? summarySnapshot.balances
      : undefined;

  // Stable row handlers — PersonRow is memoized, and these two props must
  // keep their identity across renders or every row re-renders on each
  // toast push / locale flip (see PersonRow's memo rationale).
  const openPerson = useCallback(
    (p: PersonWithBalance) => {
      if (
        !mounted.current ||
        !selectionOwnerActive.current ||
        activeVaultId !== getActiveVaultIdSyncMaybe() ||
        activeAccountId !== getAccountIdSync()
      )
        return;
      if (selectionBusyRef.current || !isCurrentHome()) return;
      const current = homeInteraction.current;
      const person = current.people.get(p.id);
      if (!person || current.confirming) return;
      if (current.selecting) {
        if (!canSelectRef.current) return;
        setSelectedPersonIds((ids) =>
          ids.includes(person.id) ? ids.filter((id) => id !== person.id) : [...ids, person.id],
        );
        return;
      }
      dismissKeyboard();
      if (currentAmounts(rowOwnerRef.current)) rememberPerson(wholePerson(person), rowOwnerRef.current);
      router.push({ pathname: "/person/[id]", params: { id: person.id } });
    },
    [router, activeVaultId, activeAccountId, homeRequest, liveScope?.epoch, selectedCurrency, dismissKeyboard],
  );
  const openHomePersonActions = useCallback(
    (p: PersonWithBalance) => {
      const current = homeInteraction.current;
      const person = current.people.get(p.id);
      if (
        !mounted.current ||
        !selectionOwnerActive.current ||
        current.selecting ||
        (!canSelectRef.current && !current.customerPins) ||
        selectionBusyRef.current ||
        current.confirming ||
        activeVaultId !== getActiveVaultIdSyncMaybe() ||
        activeAccountId !== getAccountIdSync() ||
        !person ||
        !isCurrentHome()
      )
        return;
      dismissKeyboard();
      setSheetFor(wholePerson(person));
    },
    [activeVaultId, activeAccountId, homeRequest, liveScope?.epoch, selectedCurrency, dismissKeyboard],
  );

  const sheetPinned = sheetFor !== null && pinnedPersonIds.has(sheetFor.id);
  const toggleCustomerPin = async () => {
    // BottomSheet dismisses before running this callback. Check the live row
    // and the intended action again after the dismissal animation.
    const current = homeInteraction.current;
    const id = sheetFor?.id;
    if (
      !id ||
      !activeVaultId ||
      !isCurrentHome() ||
      current.selecting ||
      current.confirming ||
      selectionBusyRef.current ||
      savingPin.current ||
      !current.people.has(id) ||
      !current.ledgerIds.has(id) ||
      !current.customerPins ||
      current.customerPins.has(id) !== sheetPinned
    )
      return;
    const next = new Set(current.customerPins);
    if (sheetPinned) next.delete(id);
    else next.add(id);
    savingPin.current = true;
    try {
      await setAppMeta(customerPinsKey(activeAccountId, activeVaultId), JSON.stringify([...next]));
      if (
        !mounted.current ||
        getActiveVaultIdSyncMaybe() !== activeVaultId ||
        getAccountIdSync() !== activeAccountId
      )
        return;
      pinVersion.current++;
      setCustomerPins(next);
      if (isCurrentHome()) {
        Haptics.selectionAsync().catch(() => undefined);
        toast.push(t(sheetPinned ? "home.customerUnpinned" : "home.customerPinned"), "success");
      }
    } catch {
      if (isCurrentHome()) toast.push(t("entry.saveFailed"), "error");
    } finally {
      savingPin.current = false;
    }
  };
  // From the hold menu. Its question stands in the same sheet; without tallies, and for
  // a shared customer that is only hidden, there is none. Undo is in the message.
  const removing = useRef(false);
  const removeCustomer = async (person: PersonWithBalance, asked: boolean) => {
    if (!activeVaultId || removing.current) return;
    removing.current = true;
    try {
      if (!rowOwner || (asked && !singlePrompt)) return;
      const current = () => isCurrentHome() && canSelectRef.current;
      const result = await removeReviewed([person], rowOwner, {
        prompt: asked ? singlePrompt : null,
        current,
        alwaysAsk: !asked && needsQuestion([person]),
        expectPrivate: !isSharedCustomer(person),
        onChanged: () => { if (mounted.current) void load(); },
      });
      if (!current()) return;
      if (result.prompt) {
        setSinglePrompt(result.prompt);
        if (!sheetFor || !needsQuestion([person])) setConfirmDeleteFor(person);
      } else {
        setConfirmDeleteFor(null);
        setSheetFor(null);
        if (result.problem) toast.push(result.problem, "error");
      }
    } catch (err) {
      console.warn("[home] removing failed", err);
      if (isCurrentHome()) toast.push(editText("failed"), "error");
    } finally {
      removing.current = false;
    }
  };
  // The person of the open menu, if everything still allows to change them.
  const menuPerson = () => {
    if (!isCurrentHome() || !canSelectRef.current || selectionBusyRef.current) return null;
    const person = sheetFor && homeInteraction.current.people.get(sheetFor.id);
    return person ? wholePerson(person) : null;
  };
  const showHidden = async (person: PersonWithBalance) => {
    if (!activeVaultId || !isCurrentHome() || showingId || selectionBusyRef.current) return;
    setShowingId(person.id);
    try {
      let shown = true;
      if (choices.hidden.has(person.id)) shown = await showInList(activeVaultId, person.id);
      if (shown && hiddenSettledCustomers.has(person.id)) {
        const key = hiddenSettledCustomersKey(activeAccountId, activeVaultId);
        const next = new Set(parseCustomerIds(await getAppMeta(key)));
        next.delete(person.id);
        await setAppMeta(key, JSON.stringify([...next]));
        if (mounted.current) setHiddenSettledCustomers(next);
      }
      if (!isCurrentHome()) return;
      if (shown)
        toast.push(t("peopleRemoved.restoredToast", { name: bidiIsolate(person.name) }), "success");
      else toast.push(editText("failed"), "error");
    } catch {
      if (isCurrentHome()) toast.push(editText("failed"), "error");
    } finally {
      if (mounted.current) setShowingId(null);
    }
  };
  const customerActions: SheetAction[] = [];
  const ledgerCustomer = !!sheetFor && ledgerIds.has(sheetFor.id);
  if (canPin && ledgerCustomer) {
    customerActions.push({
      label: t(sheetPinned ? "home.unpinCustomer" : "home.pinCustomer"),
      icon: sheetPinned ? "pin" : "pin-outline",
      onPress: toggleCustomerPin,
    });
  }
  // Only a balance that may go to somebody else: in this kaata, in a currency that is
  // switched on, of an account nobody shares. The page asks for the other customer.
  const transferCurrency = (person: PersonWithBalance) =>
    movableCurrency(
      person,
      selectedCurrency,
      [
        selectedFilterCurrencies.length === 1 ? selectedFilterCurrencies[0] : null,
        selectedCurrency,
        person.currency,
      ],
      vaults.find((vault) => vault.id === activeVaultId)?.currencies,
    );
  if (canTransfer && sheetFor && transferCurrency(sheetFor)) {
    customerActions.push({
      label: transferCopy[locale].move,
      icon: "swap-horizontal-outline",
      onPress: () => {
        const current = homeInteraction.current;
        const row = current.people.get(sheetFor.id);
        const currency = row && transferCurrency(wholePerson(row));
        if (
          !currency ||
          !isCurrentHome() ||
          !current.canTransfer ||
          current.selecting ||
          current.confirming ||
          selectionBusyRef.current
        )
          return;
        router.push({ pathname: "/transfer", params: { move: row.id, currency } });
      },
    });
  }
  if (canSelect) {
    if (ledgerCustomer || searching)
      customerActions.push({
        label: t("selection.start"),
        icon: "checkmark-circle-outline",
        onPress: () => startSelection(sheetFor ?? undefined),
      });
    customerActions.push({
      label: t("person.sheet.edit"),
      icon: "create-outline",
      onPress: () => {
        const person = menuPerson();
        if (!person) return;
        if (currentAmounts(rowOwnerRef.current)) rememberPerson(wholePerson(person), rowOwnerRef.current);
        router.push({ pathname: "/person/[id]/edit", params: { id: person.id } });
      },
    });
    if (sheetFor && choices.hidden.has(sheetFor.id))
      customerActions.push({
        label: editText("showAgain"),
        icon: "eye-outline",
        onPress: () => {
          const person = menuPerson();
          if (person) void showHidden(person);
        },
      });
    else if (sheetFor && isSharedCustomer(sheetFor))
      customerActions.push({
        label: editText("hide"),
        icon: "eye-off-outline",
        onPress: () => {
          const person = menuPerson();
          if (person && isSharedCustomer(person)) void removeCustomer(person, false);
        },
      });
    else if (sheetFor && needsQuestion([sheetFor])) {
      const question = reviewQuestion(singlePrompt);
      customerActions.push({
        label: editText("removeFromList"),
        icon: "archive-outline",
        onPress: () => {
          const person = menuPerson();
          setSinglePrompt(null);
          if (person) void removeCustomer(person, false);
        },
        step: {
          reviewKey: question.description,
          title: question.title || actionName(sheetFor),
          children: <Text style={[typography.bodySm, textDir(isRTL)]}>{question.description}</Text>,
          actions: [
            {
              label: question.confirmLabel || editText("removeFromList"),
              keepOpen: true,
              disabled: !singlePrompt || !!singlePrompt.review.missing.length,
              icon: "archive-outline",
              onPress: () => {
                const person = menuPerson();
                if (person) void removeCustomer(person, true);
              },
            },
            { label: question.cancelLabel || editText("keep"), icon: "close-outline", onPress: () => {} },
          ],
        },
      });
    } else
      customerActions.push({
        label: editText("removeFromList"),
        icon: "archive-outline",
        onPress: () => {
          const person = menuPerson();
          if (person) void removeCustomer(person, false);
        },
      });
  }

  // The words stay while a dialog closes.
  const selectionQuestion = reviewQuestion(selectionPrompt);
  const singleQuestion = reviewQuestion(singlePrompt);
  const confirmationVersion = selectionConfirmationVersion.current;
  const selectionToolbar = selecting ? (
    <SelectionToolbar
      count={selectedIds.size}
      total={selectablePeople.length}
      financialSummaries={amountsKnown ? financialSummary : []}
      allSelected={selectableIds.size > 0 && [...selectableIds].every((id) => selectedIds.has(id))}
      onClose={() => {
        if (
          activeVaultId === getActiveVaultIdSyncMaybe() &&
          activeAccountId === getAccountIdSync() &&
          isCurrentHome()
        )
          closeSelection();
      }}
      onToggleAll={() => {
        if (
          selectionBusyRef.current ||
          !canSelectRef.current ||
          activeVaultId !== getActiveVaultIdSyncMaybe() ||
          activeAccountId !== getAccountIdSync()
        )
          return;
        if (!isCurrentHome() || homeInteraction.current.confirming) return;
        const currentIds = homeInteraction.current.selectableIds;
        setSelectedPersonIds((ids) =>
          [...currentIds].every((id) => selectedIdsRef.current.has(id))
            ? ids.filter((id) => !currentIds.has(id))
            : [...new Set([...ids, ...currentIds])],
        );
      }}
      busy={selectionBusy}
      actions={[
        {
          key: "remove",
          label: t("selection.remove"),
          icon: "archive-outline",
          onPress: () => {
            if (
              selectionBusyRef.current ||
              !canSelectRef.current ||
              !isCurrentHome() ||
              selectedIdsRef.current.size === 0
            )
              return;
            dismissKeyboard();
            void removeSelected(false);
          },
        },
      ]}
    />
  ) : null;

  const controlsDisabled =
    selectionBusy || confirmRemoveIds !== null || !currentVaultScope || !currentPeopleScope;
  // Typing never waits for the list: what was typed searches as soon as it is there.
  const typingLocked = selectionBusy || confirmRemoveIds !== null;
  const prepareSearchKeyboard = () => {
    if (isCurrentHome() && filtersExpandedRef.current) {
      dismissKeyboard();
      return;
    }
    if (
      Platform.OS === "android" &&
      isCurrentHome() &&
      !selectionBusyRef.current &&
      !homeInteraction.current.confirming
    ) {
      setSearchFocused(true);
    }
  };
  const filterButton = (
    <Pressable
      ref={filterTriggerRef}
      onLayout={updateFilterAnchor}
      accessibilityRole="button"
      accessibilityLabel={t("customers.listOptions")}
      accessibilityState={{
        expanded: filtersExpanded,
        selected: listCustomized,
        disabled: controlsDisabled,
      }}
      disabled={controlsDisabled}
      onPress={() => {
        if (
          !isCurrentHome() ||
          tabRef.current !== tab ||
          selectionBusyRef.current ||
          homeInteraction.current.confirming
        )
          return;
        const expanded = !filtersExpandedRef.current;
        filtersExpandedRef.current = expanded;
        filterMeasureVersion.current++;
        setFiltersExpanded(expanded);
        setFilterAnchor(null);
        if (expanded) dismissKeyboard();
      }}
      style={[styles.filterButton, (filtersExpanded || listCustomized) && primary.solid]}
    >
      <Ionicons
        name="options-outline"
        size={icon.row}
        color={filtersExpanded || listCustomized ? colors.textInverted : colors.textDefault}
      />
    </Pressable>
  );
  const searchField = (
    <View testID="search-page-field" style={[styles.searchRow, rowDir(isRTL)]}>
      <View style={[styles.searchField, rowDir(isRTL)]}>
        <Ionicons name="search-outline" size={icon.row} color={colors.textSubtle} />
        <TextInput
          ref={searchInputRef}
          autoFocus
          autoCapitalize="none"
          accessibilityLabel={t("customers.search")}
          placeholder={
            width / fontScale < 390
              ? labels.search
              : t(
                  !allKaatas && canCreate && canEditPerson && activeAccountId
                    ? "peopleSearch.placeholder"
                    : "customers.search",
                )
          }
          placeholderTextColor={colors.textMuted}
          value={customerQuery}
          editable={!typingLocked}
          onPress={prepareSearchKeyboard}
          onFocus={prepareSearchKeyboard}
          onBlur={() => {
            if (isCurrentHome()) {
              setSearchFocused(false);
            }
          }}
          onChangeText={(query) => {
            if (
              tabRef.current === "search" &&
              isHomeScopeCurrent() &&
              !selectionBusyRef.current &&
              !homeInteraction.current.confirming
            )
              setCustomerQuery(query);
          }}
          style={[styles.searchInput, textDir(isRTL)]}
          autoCorrect={false}
          returnKeyType="search"
          submitBehavior="blurAndSubmit"
          onSubmitEditing={dismissKeyboard}
          maxLength={500}
        />
        {customerQuery ? (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={t("search.clearQuery")}
            disabled={typingLocked}
            hitSlop={8}
            onPress={() => {
              if (
                tabRef.current === "search" &&
                isHomeScopeCurrent() &&
                !selectionBusyRef.current &&
                !homeInteraction.current.confirming
              )
                setCustomerQuery("");
            }}
          >
            <Ionicons name="close-circle" size={icon.trailing} color={colors.textMuted} />
          </Pressable>
        ) : null}
      </View>
      {activeVaultId && !allKaatas ? filterButton : null}
      {keyboardLayoutShown ? (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={t("common.hideKeyboard")}
          onPress={dismissKeyboard}
          style={styles.keyboardDismiss}
        >
          <Ionicons name="chevron-down" size={icon.row} color={colors.textEmphasis} />
        </Pressable>
      ) : null}
    </View>
  );
  const inlineControls = listFiltered ? (
    <View style={styles.inlineControls}>
      <View style={[styles.resultsHeading, rowDir(isRTL)]}>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={t("search.clearAll")}
          disabled={controlsDisabled}
          onPress={() => {
            if (
              !isCurrentHome() ||
              !homeInteraction.current.canClearFilters ||
              selectionBusyRef.current ||
              homeInteraction.current.confirming
            )
              return;
            setCustomerQuery("");
            changeListPreference({ ...DEFAULT_CUSTOMER_LIST });
          }}
        >
          <Text style={[styles.clearLabel, textDir(isRTL)]}>{t("search.clearAll")}</Text>
        </Pressable>
        {customerQuery.trim().length > 0 ? (
          <Text style={[styles.resultCount, textDir(isRTL)]} accessibilityLiveRegion="polite">
            {t(
              shownCustomers.length === 1 ? "customers.search.result" : "customers.search.results",
              {
                count: shownCustomers.length,
              },
            )}
          </Text>
        ) : balanceFilter === "collect" || balanceFilter === "pay" ? (
          <Text
            testID="customer-filter-count"
            style={[styles.filterCount, textDir(isRTL)]}
            accessibilityLabel={t(
              homePeople.length === 1
                ? "customers.filteredCount.one"
                : "customers.filteredCount.other",
              { count: homePeople.length },
            )}
            accessibilityLiveRegion="polite"
          >
            {homePeople.length}
          </Text>
        ) : null}
      </View>
      <View style={[styles.filterChipRow, rowDir(isRTL)]}>
        {balanceFilter !== "all" ? (
          <CustomerFilterChip
            label={t(`customers.balanceFilter.${balanceFilter}`)}
            clearHint={t("customers.balanceFilter.clear")}
            onClear={() => changeListPreference({ ...listPreference, direction: "all" })}
          />
        ) : null}
        {currencyFilter ? (
          <CustomerFilterChip
            label={`${t("customers.currencyFilter")}: ${selectedFilterCurrencies.map(getCurrencyLabel).join(locale === "en" ? ", " : "، ")}`}
            clearHint={t("customers.currencyFilter.clear")}
            onClear={() => changeListPreference({ ...listPreference, currency: undefined })}
          />
        ) : null}
        <GroupFilterChip
          groupFilterLabel={groupFilterLabel}
          groupFilterCount={groupFilterCount}
          onClearGroupFilter={() => changeListPreference({ ...listPreference, group: "all" })}
        />
      </View>
    </View>
  ) : null;

  const filtersVisible = searching && filtersExpanded && currentPeopleScope && currentVaultScope;
  const headerActionsDisabled =
    selecting ||
    selectionBusy ||
    confirmRemoveIds !== null ||
    filtersExpanded ||
    vaultPickerVisible ||
    !!sheetFor ||
    !!confirmDeleteFor ||
    batteryDialogOpen ||
    oemDialogOpen ||
    bleSettingsDialogOpen ||
    signOutConfirm ||
    signingOut ||
    !!forceUpdate;
  const headerInteraction = useRef({
    accountId: sessionAccountId,
    disabled: headerActionsDisabled,
  });
  headerInteraction.current = { accountId: sessionAccountId, disabled: headerActionsDisabled };
  const preventSearchBack =
    searchPage &&
    !forceUpdate &&
    !(loaded && !self) &&
    (headerActionsDisabled || notificationDropdownVisible || !!missingBooks);
  usePreventRemove(preventSearchBack);
  const openFriendDestination = (accountId?: string) => {
    if (
      !mounted.current ||
      tabRef.current !== "search" ||
      !selectionOwnerActive.current ||
      friendsOpening.current ||
      !sessionAccountId ||
      sessionAccountId !== getSessionAccountIdSync() ||
      headerInteraction.current.accountId !== sessionAccountId ||
      headerInteraction.current.disabled
    )
      return;
    friendsOpening.current = true;
    cancelStoreReview();
    dismissKeyboard();
    if (accountId) router.push({ pathname: "/people/[accountId]", params: { accountId } });
    else router.push("/people/qr");
  };
  const discoveryActive = searching && !allKaatas && peopleSearch.visible;
  const directoryFriends = discoveryActive
    ? peopleSearch.people.filter((person) => person.is_friend)
    : [];
  const searchFriends =
    searching && !allKaatas && sessionAccountId ? (
      <HomeFriendsSection
        matchesOnly={!!activeVaultId}
        query={customerQuery}
        enabled={loaded && !forceUpdate}
        disabled={headerActionsDisabled}
        directoryMatches={directoryFriends}
        excludeAccountIds={peopleSearch.matches?.shownAccountIds}
        onSelect={(person) => openFriendDestination(person.account_id)}
      />
    ) : null;
  const filterContent = (
    <>
      <CustomerListOptions
        compact
        embedded
        amountSortAvailable={amountSortAvailable}
        currencies={filterCurrencies}
        preference={listPreference}
        groups={customerGroups}
        isRTL={isRTL}
        onChange={changeListPreference}
      />
      {canManageGroups ? (
        <Button
          label={t("groups.manage")}
          icon="add-outline"
          variant="secondary"
          fullWidth
          onPress={() => {
            if (
              !isCurrentHome() ||
              selectionBusyRef.current ||
              !actions.current.canManageGroups ||
              !activeVaultId ||
              homeInteraction.current.confirming
            )
              return;
            Keyboard.dismiss();
            router.push({ pathname: "/groups", params: { vaultId: activeVaultId } });
          }}
        />
      ) : null}
    </>
  );

  const accountReady = loaded && activeAccountId === getAccountIdSync();
  const ready = accountReady && activeVaultId === getActiveVaultIdSyncMaybe();
  const dashboardActive = ready && fullBook && tab === "dashboard";
  const [openedDashboard, setOpenedDashboard] = useState<string | null>(null);
  useEffect(() => {
    if (dashboardActive) setOpenedDashboard(summaryScopeKey);
  }, [dashboardActive, summaryScopeKey]);
  const dockAccess = useRef<{
    vault: string | null;
    account: string | null;
    transactions: boolean;
  } | null>(null);
  const accessSettled = !fullBook || canAccessTransactions !== null;
  const previousDock = dockAccess.current;
  const sameDockScope =
    previousDock?.vault === activeVaultId && previousDock.account === activeAccountId;
  // Give the dock its final slots on first paint. During a same-book recheck,
  // keep the previous layout without granting access to Books.
  const dockReady = ready && (accessSettled || sameDockScope);
  const transactionsPending = !accessSettled && sameDockScope && previousDock.transactions;
  useLayoutEffect(() => {
    if (!ready) dockAccess.current = null;
    else if (accessSettled) {
      dockAccess.current = {
        vault: activeVaultId,
        account: activeAccountId,
        transactions: showTransactions,
      };
    }
  }, [ready, accessSettled, activeVaultId, activeAccountId, showTransactions]);
  // The start screen of the app goes away when this page can be drawn whole: header,
  // list, tab bar and the add button together. Behind another page nobody waits for it.
  const [releaseStart] = useState(() => (searchPage ? null : holdCustomerStartPicture(liveScope)));
  const pictureReady =
    !focused ||
    !!forceUpdate ||
    (loaded && (!self || loadError || !activeVaultId || (dockReady && caps.resolved)));
  useEffect(() => {
    if (pictureReady) releaseStart?.();
  }, [pictureReady, releaseStart]);
  useEffect(() => () => releaseStart?.(), [releaseStart]);
  // What this page shows is the first frame of the next one with the same list.
  useEffect(() => {
    if (!loaded || loadError || !self || !activeVaultId || !currentPeopleScope) return;
    if (!rowOwner || !currentAmounts(rowOwner)) return;
    rememberHome(
      rowOwner, selectedCurrency,
      {
        self,
        people: allPeople,
        firstRows: visibleHomePeople.slice(0, 30).map(({ id, name }) => ({ id, name })),
        rowLayout,
        peopleScope,
        summary: summarySnapshot,
        groups: customerGroups,
        groupByPerson,
        credit: creditByCurrency,
        preference: savedListPreference,
        pins: customerPins,
        hiddenSettled: hiddenSettledCustomers,
        choices,
        user: cachedUser,
        bound: hasAccountBinding,
        vaults,
      },
    );
  }, [
    loaded,
    loadError,
    self,
    activeVaultId,
    activeAccountId,
    currentPeopleScope,
    rowOwner,
    rowLayout,
    visibleHomePeople,
    selectedCurrency,
    allPeople,
    peopleScope,
    summarySnapshot,
    customerGroups,
    groupByPerson,
    creditByCurrency,
    savedListPreference,
    customerPins,
    hiddenSettledCustomers,
    choices,
    cachedUser,
    hasAccountBinding,
    vaults,
  ]);
  const showFind = tab === "home" && ready && !keyboardLayoutShown && !headerActionsDisabled;
  // This launcher only navigates to Search. Retain its last verified
  // same-book copy during a routine permission recheck; Search still uses
  // canCreate to gate every add flow.
  const findAddLabel = canCreate || (currentVaultScope && caps.recheckingCanAddPerson);
  const homeClearance = bottomClearance + (showFind ? FLOATING_ADD_CLEARANCE : 0);
  const switchKaata = async (vaultId: string) => {
    if (
      !isHomeScopeCurrent() ||
      tabRef.current !== tab ||
      picked.current ||
      selectionBusyRef.current ||
      !pickerItems.some((v) => v.id === vaultId) ||
      vaultId === activeVaultId ||
      openLimited(vaultId)
    )
      return;
    const request: KaataSwitch = { id: vaultId, account: activeAccountId, tab };
    picked.current = request;
    dismissKeyboard();
    setCustomerQuery("");
    setAllKaatas(false);
    try {
      await setActiveVaultId(vaultId);
      if (
        !mounted.current ||
        getAccountIdSync() !== request.account ||
        getActiveVaultIdSyncMaybe() !== vaultId
      )
        return;
      await load();
      if (
        !mounted.current ||
        getAccountIdSync() !== request.account ||
        getActiveVaultIdSyncMaybe() !== vaultId
      )
        return;
      void refreshCreditPolicies(vaultId).catch(() => undefined);
      toast.push(t("menu.allKaatas.switched"), "success");
    } catch (err) {
      console.warn("[home] setActiveVaultId failed", err);
      if (mounted.current && getAccountIdSync() === request.account)
        toast.push(t("menu.allKaatas.switchFailed"), "error");
    } finally {
      if (picked.current === request && getActiveVaultIdSyncMaybe() !== vaultId)
        picked.current = null;
    }
  };
  // Settings are always those of the open kaata, so it opens first.
  const editKaata = async (vaultId: string) => {
    if (vaultId !== getActiveVaultIdSyncMaybe()) await switchKaata(vaultId);
    // switchKaata answers nothing, also when it did not switch.
    if (
      mounted.current &&
      selectionOwnerActive.current &&
      activeAccountId === getAccountIdSync() &&
      vaultId === getActiveVaultIdSyncMaybe()
    )
      router.push("/vault/settings");
  };
  const currentProfile = () =>
    profileFocused && tabRef.current === "profile" && isHomeScopeCurrent();
  const navigateFromProfile = (path: Href) => {
    if (currentProfile()) router.push(path);
  };

  const profileProps: ProfileSettingsProps = {
    useCase,
    useCaseBusy,
    onChangeUseCase: async (next) => {
      if (!currentProfile() || savingUseCase.current) return;
      savingUseCase.current = true;
      setUseCaseBusy(true);
      try {
        await setAppMeta(KAATA_USE_KEY, next);
        // Reject an older read from a ledger refresh that started before the save.
        useCaseVersion.current++;
        if (mounted.current && activeAccountId === getAccountIdSync()) setUseCase(next);
      } catch {
        if (currentProfile()) toast.push(t("entry.saveFailed"), "error");
      } finally {
        savingUseCase.current = false;
        if (mounted.current) setUseCaseBusy(false);
      }
    },
    visible: tab === "profile",
    focused: profileFocused,
    bottomClearance,
    signedInUser: sessionUser,
    gravatar,
    localName: self?.name,
    activeAccountId,
    activeVaultId,
    vaults: pickerItems,
    archivedCount: archivedVaults.length,
    onNavigate: navigateFromProfile,
    onOpenArchived: () => navigateFromProfile("/vault/archived"),
    shopModeEnabled,
    shopModeBusy,
    activePeers: meshActivePeers,
    onDismiss: () => {
      if (currentProfile()) setTab("home");
    },
    onSignOut: async () => {
      if (!currentProfile() || checkingSignOut.current) return;
      checkingSignOut.current = true;
      try {
        const work = await phoneOnlyWork().catch(() => null);
        if (!currentProfile()) return;
        setSignOutWarning(
          !work ? t("account.differentAccount.unchecked")
            : work.count ? t("menu.account.signOut.confirm.unsent") : "",
        );
        setSignOutConfirm(true);
      } finally {
        checkingSignOut.current = false;
      }
    },
    onSelectVault: (to) => {
      if (!currentProfile()) return;
      void switchKaata(to);
      if (!isLimitedVault(to)) setTab("home");
    },
    onAddVault: () => navigateFromProfile("/vault/new"),
    onManageCurrentKaata: () => navigateFromProfile("/vault/settings"),
    onOpenAccount: () => navigateFromProfile("/account"),
    onScanPairingCode: () => navigateFromProfile("/vault/pair-scan"),
    onToggleShopMode: async (next) => {
      if (!currentProfile() || shopModeBusy) return;
      // Phase 7 D-SHOP-MODE-UNGATING: account_id is NOT required.
      // The pre-condition becomes "has at least one vault with a
      // trust anchor", which startShopMode() enforces by throwing
      // ShopModeNotAvailableError on failure. We catch that below
      // and surface a toast.
      // Phase 5.1 battery dialog still applies on first toggle-on.
      if (next && Platform.OS === "android") {
        const shouldPrompt = await shouldPromptBatteryExemption();
        if (shouldPrompt) {
          setBatteryDialogOpen(true);
          return;
        }
        // Already saw the one-time explainer — but may still NOT be on the
        // Doze whitelist (an older build only opened settings; or they
        // declined). The exemption is the load-bearing swipe-survival
        // permission, so re-assert the REAL intent on every enable until
        // granted. No-ops (resolves true) when already exempt.
        try {
          const exempt = await isIgnoringBatteryOptimizations();
          if (!exempt) await requestBatteryExemption();
        } catch {
          /* best-effort */
        }
        // One-time OEM autostart prompt (MIUI/EMUI etc.) on devices that have
        // such a screen — fires after this toggle-on completes (below).
        if (await shouldPromptOemAutostart()) setOemDialogOpen(true);
      }
      setShopModeBusy(true);
      // Optimistic flip — revert on failure.
      setShopModeEnabled(next);
      try {
        const mesh = await import("../lib/mesh");
        if (next) {
          // BLE runtime perms must be granted BEFORE calling
          // startShopMode — otherwise startBLEPeripheralMode hits a
          // SecurityException for BLUETOOTH_ADVERTISE and the OS
          // kills the process. The MeshController owns the rationale
          // dialog flow, but for the home-screen-direct toggle we
          // skip the rationale and request immediately. If the user
          // denies, we throw and the catch below reverts the toggle
          // with an honest toast.
          if (Platform.OS === "android") {
            const perms = await import("../lib/mesh/ble-permissions");
            const has = await perms.hasBlePermissions();
            if (!has) {
              const res = await perms.requestBlePermissions();
              if (res.kind === "never_ask_again") {
                // The OS will never show the dialog again — a generic
                // "could not toggle" toast here was a dead end users
                // retried in vain. Route to system settings instead.
                setShopModeEnabled(false);
                setBleSettingsDialogOpen(true);
                return;
              }
              if (res.kind !== "ok") {
                throw new Error("BLE permission required for Nearby sync");
              }
            }
          }
          await mesh.startShopMode();
          // ONE toggle: also turn on the native background engine + inject
          // the signing seed (sync IS background sync).
          await applyFullSync(true);
          toast.push(t("menu.sync.shopMode.startedToast"), "success");
        } else {
          // userInitiated: this is the ONE path that clears the persisted
          // intent. startShopMode (on) writes "1"; stopShopMode (off, here)
          // writes "0". Every other stop preserves intent so the mesh
          // auto-resumes on the next launch.
          await mesh.stopShopMode({ userInitiated: true });
          await applyFullSync(false);
        }
      } catch (err) {
        const terminal = err instanceof Error && err.name === "ShopModeNotAvailableError";
        if (terminal) {
          // No mesh-eligible vault — honestly revert AND clear the intent
          // (there is nothing to auto-resume to).
          setShopModeEnabled(false);
          await setAppMeta("shop_mode_enabled", "0");
          toast.push(err.message, "error");
        } else {
          // Transient (Bluetooth momentarily off, radio busy, FGS race).
          // Keep the intent ON — startShopMode already persisted "1", and
          // MeshController retries with backoff and again on next launch.
          // Flipping the toggle back OFF here is exactly the behaviour the
          // user complained about, so we leave it ON and stay quiet.
          if (__DEV__) console.warn("[home] shop mode start retrying", err);
        }
      } finally {
        setShopModeBusy(false);
      }
    },
  };

  const addBusy = useRef(false);
  const addIsCurrent = () =>
    tabRef.current === "search" &&
    isCurrentHome() &&
    actions.current.canCreate &&
    !homeInteraction.current.allKaatas &&
    !headerInteraction.current.disabled &&
    !filtersExpandedRef.current &&
    !picked.current;
  const manualNameOrNumber = customerQuery.trim().startsWith("@") ? "" : customerQuery.trim();
  const addCustomer = async (source: DeviceContact | string = manualNameOrNumber) => {
    if (!addIsCurrent() || addBusy.current) return;
    addBusy.current = true;
    try {
      const guard = await getActiveVaultArchivedState();
      if (!addIsCurrent()) return;
      if (guard.state === "archived") {
        toast.push(t("home.fab.blockedArchived"), "error");
        return;
      }
      if (guard.state === "none") {
        toast.push(t("entry.noActiveVault"), "error");
        return;
      }
      Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => undefined);
      dismissKeyboard();
      const draft = preparePersonDraft(source);
      router.push({
        pathname: "/person/new",
        params: { mode: "add", ...(draft ? { draft } : {}) },
      });
    } catch {
      if (addIsCurrent()) toast.push(t("common.refreshFailed"), "error");
    } finally {
      addBusy.current = false;
    }
  };
  const openSearchResult = async (result: AllKaataSearchResult) => {
    const { vaultId, personId } = result;
    const canOpen = () =>
      isCurrentHome() &&
      tabRef.current === "search" &&
      homeInteraction.current.allKaatas &&
      actions.current.canSearchAcross &&
      activeAccountId === getSessionAccountIdSync() &&
      !isLimitedVault(vaultId);
    if (!canOpen()) return;
    dismissKeyboard();
    const validTarget = () =>
      mounted.current &&
      selectionOwnerActive.current &&
      tabRef.current === "search" &&
      activeAccountId === getAccountIdSync() &&
      activeAccountId === getSessionAccountIdSync() &&
      getActiveVaultIdSyncMaybe() === vaultId &&
      !isLimitedVault(vaultId);
    if (vaultId !== activeVaultId) {
      // Customer details, edits and tallies use the active Kaata and its own currency.
      const session = await captureCurrentSession();
      if (session.accountId !== activeAccountId || !canOpen()) return;
      // A guest can switch locally owned Kaatas. A bound account whose
      // session has expired must never be treated as a guest.
      if (!!session.jwt !== (session.accountId !== null)) return;
      const apply = session.jwt ? applyForCurrentSession : applyForUnchangedLocalSession;
      const switched = await apply(session, async () => {
        if (!canOpen()) return false;
        await setActiveVaultId(vaultId);
        return true;
      });
      if (!switched) return;
      if (validTarget()) await applyVaultCurrency(vaultId);
      if (mounted.current) void load();
    }
    if (validTarget()) router.push({ pathname: "/person/[id]", params: { id: personId } });
  };
  const selectTab = (next: HomeTab | "search" | "notifications") => {
    if (
      !ready ||
      !isHomeScopeCurrent() ||
      tabRef.current !== tab ||
      vaultPickerVisible ||
      selectionBusyRef.current ||
      filtersExpandedRef.current ||
      homeInteraction.current.confirming ||
      picked.current ||
      ((next === "profile" || next === "notifications" || next === "search") &&
        headerInteraction.current.disabled) ||
      ((next === "dashboard" || next === "inventory") && !actions.current.fullBook) ||
      ((next === "inventory" || next === "hawala") && next !== actions.current.useCase) ||
      ((next === "transactions" || next === "hawala") &&
        (!actions.current.fullBook || !actions.current.canAccessTransactions))
    )
      return;
    if (next === "notifications" || next === "profile" || next === "search") cancelStoreReview();
    if (next === tab) {
      if (searching) searchInputRef.current?.focus();
      if (tab === "home") homeScrollRef.current?.scrollTo({ y: 0, animated: true });
      return;
    }
    dismissKeyboard();
    lastBackPressRef.current = 0;
    if (next === "search") {
      router.push("/customer-search");
      return;
    }
    if (next === "notifications" && tab !== "notifications" && tab !== "search")
      inboxReturn.current = tab;
    if (selecting && next !== "home") closeSelection();
    setCustomerQuery("");
    setTab(next);
  };
  const notificationDropdown = useNotificationDropdown({
    count: inbox.count,
    disabled: !ready || !focused || tab === "notifications" || headerActionsDisabled,
    onOpen: () => {
      cancelStoreReview();
      dismissKeyboard();
    },
    onVisibilityChange: setNotificationDropdownVisible,
    onSeeAll: () => selectTab("notifications"),
    children: (navigate) => (
      <NotificationPreview
        source={inbox}
        navigate={navigate}
        getSource={() => inboxSource.current}
      />
    ),
  });
  const bookName =
    pickerItems.find((item) => item.id === activeVaultId)?.name ?? self?.shop_name ?? "";
  const kaataName = ready
    ? bookName || self?.name || ""
    : accountReady
      ? pickerItems.find((item) => item.id === getActiveVaultIdSyncMaybe())?.name ?? ""
      : "";
  const canSwitch = ready && pickerItems.length > 0;
  const kaataSwitcher = canSwitch ? (
    <Pressable
      testID="kaata-switcher"
      onPress={() => {
        if (
          !isHomeScopeCurrent() ||
          tabRef.current !== tab ||
          selectionBusyRef.current ||
          filtersExpandedRef.current ||
          homeInteraction.current.confirming ||
          picked.current
        )
          return;
        dismissKeyboard();
        // Home keeps this list current by itself: on focus, on every change in a
        // kaata, on another account and after the background. Reading the whole
        // book again here made the sheet and its first taps wait for it.
        setVaultPickerVisible(true);
      }}
      hitSlop={6}
      accessibilityRole="button"
      accessibilityLabel={t("menu.title.vaultSwitcher")}
      accessibilityValue={{ text: kaataName }}
      accessibilityState={{ expanded: vaultPickerVisible }}
      style={({ pressed }) => [
        styles.headerTitleBlock,
        styles.kaataButton,
        rowDir(isRTL),
        pressed && styles.kaataButtonPressed,
      ]}
    >
      <Text
        style={[styles.headerTitle, styles.kaataButtonTitle, textDir(isRTL)]}
        numberOfLines={largeText ? 2 : 1}
      >
        {kaataName}
      </Text>
      <Ionicons name="chevron-down" size={icon.trailing} color={colors.textSubtle} />
    </Pressable>
  ) : kaataName ? (
    <Text style={[styles.headerTitle, textDir(isRTL)]} numberOfLines={largeText ? 2 : 1}>
      {kaataName}
    </Text>
  ) : null;
  const closePage = () => {
    if (
      !selectionOwnerActive.current ||
      tabRef.current !== tab ||
      (tab !== "search" && tab !== "notifications") ||
      headerInteraction.current.disabled ||
      filtersExpandedRef.current ||
      picked.current ||
      (tab === "notifications" && !isHomeScopeCurrent())
    )
      return;
    dismissKeyboard();
    if (tab === "search") {
      if (router.canGoBack()) router.back();
      else router.replace("/");
    } else {
      setCustomerQuery("");
      setTab(inboxReturn.current);
    }
  };
  const pageHeading = (label?: string, { badge }: { badge?: ReactNode } = {}) => {
    const back = searching || tab === "notifications";
    const bell = tab !== "notifications" && ready ? notificationDropdown.trigger : null;
    const headerWidth = width - insets.left - insets.right - HEADER_GUTTER * 2;
    const titleSpace =
      headerWidth -
      (Number(back) + Number(!!bell)) * (TOUCH_MIN + HEADER_GAP) -
      (badge ? headerWidth / 4 + HEADER_GAP : 0) -
      HEADER_GAP;
    const switcherSpace = kaataSwitcher ? HEADER_SWITCHER_RESERVE + HEADER_GAP : 0;
    // Let the name truncate before the title shrinks. At narrow widths or large
    // text sizes, give the switcher its own row when both need more room.
    const stacked =
      !!label && !!kaataSwitcher && titleSpace - switcherSpace < HEADER_TITLE_ALLOWANCE * fontScale;
    const maxTitleWidth = Math.max(0, titleSpace - (stacked ? 0 : switcherSpace));
    const heading = (
      <View
        style={[!stacked && styles.header, styles.headerRow, rowDir(isRTL)]}
        testID={stacked ? "kaata-page-header-row" : "kaata-page-header"}
      >
        {back && (
          <Pressable
            testID="home-mode-back"
            accessibilityRole="button"
            accessibilityLabel={t("common.back")}
            disabled={headerActionsDisabled}
            onPress={closePage}
            style={styles.scanButton}
          >
            <Ionicons
              name={isRTL ? "arrow-forward" : "arrow-back"}
              size={24}
              color={colors.textDefault}
            />
          </Pressable>
        )}
        {label ? (
          <Text
            accessibilityRole="header"
            testID="kaata-page-title"
            numberOfLines={1}
            adjustsFontSizeToFit
            minimumFontScale={0.75}
            style={[styles.tabTitle, { maxWidth: maxTitleWidth }, textDir(isRTL)]}
          >
            {label}
          </Text>
        ) : null}
        {badge}
        <View style={styles.headerSpacer} pointerEvents="none" />
        {bell}
        {!stacked && kaataSwitcher}
      </View>
    );
    if (!stacked) return heading;
    return (
      <View style={[styles.header, styles.stackedHeader]} testID="kaata-page-header">
        {heading}
        <View style={[styles.headerSwitcherRow, rowDir(isRTL)]}>{kaataSwitcher}</View>
      </View>
    );
  };
  const showCustomerList = ready && currentPeopleScope && (!loadError || allPeople.length > 0);
  // Commit only geometry, never ad content, above the locale and account
  // remounts. Even the pending names are already readable customer rows.
  const pendingRows = !loaded && warm?.amounts === "unknown" && belongsToOpenKaata(warm.scope);
  const reserved = useRef<{
    vault: string | null;
    button: boolean;
    banner: ReturnType<typeof bannerShape> | null;
  } | null>(null);
  const visiting = focused && tab === "home" && !searchPage;
  const initialSlides = knownSlides ?? sponsorSlides;
  const hasCustomers = !pendingRows && visibleAllPeople.length > 0;
  const spaceForAds =
    reserved.current && reserved.current.vault === activeVaultId
      ? reserved.current
      : {
          vault: activeVaultId,
          button: hasCustomers && !!sponsorship?.button.enabled,
          banner: hasCustomers && initialSlides.length ? bannerShape(initialSlides) : null,
        };
  useLayoutEffect(() => {
    if (!visiting) reserved.current = null;
    else if (pendingRows || (showCustomerList && currentVaultScope)) reserved.current = spaceForAds;
  }, [visiting, pendingRows, showCustomerList, currentVaultScope, spaceForAds]);
  const bannerSpace = spaceForAds.banner;
  const liveShape = sponsorSlides.length ? bannerShape(sponsorSlides) : null;
  const matchesSpace =
    liveShape && liveShape.ratio === bannerSpace?.ratio && liveShape.header === bannerSpace.header;
  const searchActionsInList = searching && !!activeVaultId && !allKaatas && showCustomerList;
  const showNewCustomer = searchActionsInList && canCreate && !selecting && !savedPhone;
  const newCustomerLabel = manualNameOrNumber
    ? t("personAdd.add", { name: manualNameOrNumber })
    : t("home.newCustomer");
  const searchActions =
    searching && (showNewCustomer || sessionAccountId) ? (
      <View testID="search-actions" style={[styles.searchActions, rowDir(isRTL)]}>
        {showNewCustomer ? (
          <Pressable
            testID="search-new-customer"
            accessibilityRole="button"
            accessibilityLabel={newCustomerLabel}
            disabled={controlsDisabled || headerActionsDisabled}
            onPress={() => void addCustomer()}
            style={({ pressed }) => [
              styles.newCustomerAction,
              rowDir(isRTL),
              pressed && { opacity: 0.6 },
            ]}
          >
            <Ionicons name="add-circle-outline" size={24} color={colors.textEmphasis} />
            <Text
              style={[styles.newCustomerLabel, textDir(isRTL)]}
              numberOfLines={manualNameOrNumber ? 2 : undefined}
            >
              {newCustomerLabel}
            </Text>
          </Pressable>
        ) : null}
        {sessionAccountId ? (
          <Pressable
            testID="search-qr"
            accessibilityRole="button"
            accessibilityLabel={t("peopleQr.title")}
            onPress={() => openFriendDestination()}
            disabled={headerActionsDisabled}
            style={({ pressed }) => [styles.scanButton, pressed && { opacity: 0.6 }]}
          >
            <Ionicons name="qr-code-outline" size={22} color={colors.textDefault} />
          </Pressable>
        ) : null}
      </View>
    ) : null;
  const directory =
    searching && !allKaatas ? (
      <PeopleSearchSection
        matchesOnly={!!activeVaultId && (canCreate || homePeople.length > 0)}
        search={peopleSearch}
        excludeAccountIds={
          sessionAccountId
            ? new Set([
                ...(peopleSearch.matches?.shownAccountIds ?? []),
                ...directoryFriends.map((person) => person.account_id),
              ])
            : undefined
        }
        localPeople={visibleAllPeople}
        visiblePeople={shownCustomers}
        actionLabel={t("peopleProfile.view")}
        opensProfile
        onSelect={(person) => {
          if (!isHomeScopeCurrent() || tabRef.current !== "search" || selecting) return;
          dismissKeyboard();
          router.push({
            pathname: "/people/[accountId]",
            params: { accountId: person.account_id },
          });
        }}
      />
    ) : null;

  if (forceUpdate) return <Redirect href="/update-prompt" />;
  if (loaded && !self) return <Redirect href="/onboarding" />;

  return (
    <View
      ref={overlaySurfaceRef}
      collapsable={false}
      style={styles.container}
      onLayout={updateFilterAnchor}
      onTouchStart={cancelStoreReview}
    >
      {searchPage && <Stack.Screen options={{ gestureEnabled: !preventSearchBack && searching }} />}
      <BlurTargetView
        ref={filterBlurTargetRef}
        collapsable={false}
        style={styles.body}
        accessibilityElementsHidden={filtersVisible}
        importantForAccessibility={filtersVisible ? "no-hide-descendants" : "auto"}
      >
        <SafeAreaView style={styles.container} edges={["top", "left", "right"]}>
          {/* The inner blur target excludes the glass itself. The outer one
              still covers the whole page and dock while filters are open. */}
          <BlurTargetView ref={tabBlurTargetRef} collapsable={false} style={styles.body}>
            {fullBook && (dashboardActive || openedDashboard === summaryScopeKey) && (
              <DashboardPage
                dockScroll={tabMotion.dockScroll}
                embedded
                enabled={dashboardActive}
                header={dashboardActive ? pageHeading(labels.dashboard) : undefined}
                onSelectKaata={(id) => {
                  if (hasGold()) void switchKaata(id);
                }}
                key={`dashboard:${summaryScopeKey}`}
                bottomClearance={bottomClearance}
              />
            )}
            {tab === "notifications" && accountReady ? (
              <>
                {pageHeading(t("inbox.title"))}
                <FullNotificationInbox source={inbox} bottomClearance={bottomClearance} />
              </>
            ) : !browsing &&
              (!ready ||
                tab === "notifications" ||
                (transactionTab && canAccessTransactions === null)) ? (
              <LoadingSkeleton variant={transactionTab ? "books" : "list"} />
            ) : null}
            {/* A tab that was opened once stays as it was left. Its key drops it with the
                kaata and the account; without the right to see it, it is gone. */}
            {ready ? (
              <KeptTab key={`profile:${keptScope}`} active={tab === "profile"}>
                <ProfileSettingsSheet
                  {...profileProps}
                  header={pageHeading(labels.profile)}
                  dockScroll={tabMotion.dockScroll}
                />
              </KeptTab>
            ) : null}
            {ready && showTransactions ? (
              <KeptTab
                key={`books:${useCase}:${keptScope}`}
                active={tab === "transactions"}
              >
                <BooksPage
                  hawalaPinned={useCase === "hawala"}
                  dockScroll={tabMotion.dockScroll}
                  header={pageHeading(t("books.title"))}
                  bottomClearance={bottomClearance}
                />
              </KeptTab>
            ) : null}
            {ready && showTransactions && useCase === "hawala" ? (
              <KeptTab key={`hawala:${keptScope}`} active={tab === "hawala"}>
                <HawalaTab
                  dockScroll={tabMotion.dockScroll}
                  header={pageHeading(labels.hawala)}
                  bottomClearance={bottomClearance}
                />
              </KeptTab>
            ) : null}
            {ready && fullBook && useCase === "inventory" ? (
              <KeptTab key={`inventory:${keptScope}`} active={tab === "inventory"}>
                <InventoryHome
                  dockScroll={tabMotion.dockScroll}
                  header={pageHeading(labels.inventory)}
                  bottomClearance={bottomClearance}
                />
              </KeptTab>
            ) : null}
            <KeptTab key={`customers:${locale}`} active={browsing}>
              <>
                {!searching && (
                  <>
                    {pageHeading(t("home.title"), {
                      badge:
                        caps.resolved && caps.role === "viewer" && currentVaultScope ? (
                          <View style={styles.readOnlyBadge}>
                            <Ionicons name="eye-outline" size={12} color={colors.textSubtle} />
                            <Text style={styles.readOnlyBadgeText}>
                              {t("vaultSettings.role.viewer")}
                            </Text>
                          </View>
                        ) : null,
                    })}

                    {activeVaultId && <RialReview key={"rial:"+activeVaultId} vault={activeVaultId} />}
                    {activeVaultId && <LostHawalas key={activeVaultId} vault={activeVaultId} />}
                    <UpdateBanner
                      welcomeGuidance={
                        loaded &&
                        !loadError &&
                        currentPeopleScope &&
                        currentVaultScope &&
                        caps.resolved
                          ? visibleAllPeople.length > 0
                            ? "open_customer"
                            : canCreate
                              ? "add_customer"
                              : "empty_read_only"
                          : undefined
                      }
                    />
                  </>
                )}
                {/* Keep the same search field mounted through keyboard and filter transitions. */}
                <SearchKeyboardFrame style={styles.body} avoidAndroidKeyboard>
                  <View style={styles.body}>
                    {searching ? (
                      <View testID="search-page">
                        {pageHeading()}
                        {multipleBooks && (
                          <SearchScope
                            all={allKaatas}
                            disabled={controlsDisabled || selecting || filtersExpanded}
                            onChange={(all) => {
                              if (
                                !isCurrentHome() ||
                                tabRef.current !== "search" ||
                                !actions.current.multipleBooks ||
                                homeInteraction.current.selecting ||
                                filtersExpandedRef.current
                              )
                                return;
                              if (all && boundWithoutSession) dismissKeyboard();
                              setAllKaatas(all);
                            }}
                          />
                        )}
                        {!searchActionsInList ? searchActions : null}
                      </View>
                    ) : null}
                    {searching && allKaatas ? (
                      multipleBooks && boundWithoutSession ? (
                        <EmptyState
                          isRTL={isRTL}
                          title={t("search.signInAgain")}
                          action={
                            <Button
                              label={t("menu.account.signIn.choose")}
                              onPress={() => {
                                if (
                                  isCurrentHome() &&
                                  homeInteraction.current.allKaatas &&
                                  !getSessionAccountIdSync()
                                )
                                  router.push("/sign-in");
                              }}
                            />
                          }
                        />
                      ) : canSearchAcross && activeVaultId ? (
                        <AllKaataResults
                          accountId={activeAccountId}
                          activeVaultId={activeVaultId}
                          query={customerQuery}
                          onOpen={openSearchResult}
                        />
                      ) : null
                    ) : ready && !activeVaultId && searching ? (
                      <ScrollView
                        keyboardShouldPersistTaps="handled"
                        keyboardDismissMode={Platform.OS === "ios" ? "interactive" : "on-drag"}
                        contentContainerStyle={styles.noBookSearch}
                      >
                        {searchFriends}
                        {directory}
                        {!peopleSearch.visible && !sessionAccountId && (
                          <EmptyState
                            title={t("peopleSearch.title")}
                            subtitle={t("peopleSearch.placeholder")}
                            isRTL={isRTL}
                          />
                        )}
                      </ScrollView>
                    ) : ready && !activeVaultId ? (
                      // No kaatas yet — a fresh account that hasn't created one, or one where
                      // the last kaata was just left/archived. A DELIBERATE "create your
                      // first kaata" screen; the app never silently auto-creates a kaata.
                      // (Matee: "don't auto-create ... make a default screen for when there
                      // are no kaatas, like onboarding the user to make a kaata".)
                      <ScrollView
                        alwaysBounceVertical
                        refreshControl={refreshControl}
                        contentContainerStyle={{ flexGrow: 1, paddingBottom: 24 + homeClearance }}
                        scrollIndicatorInsets={{ bottom: homeClearance }}
                      >
                        <View style={styles.noKaataWrap}>
                          {/* Was a THIRD "there is nothing here" vocabulary: an 18/14 headline
              pair, a full step louder than the 15/13 every other empty moment in
              the app uses (home and person detail's fresh page). The
              shared atom now owns the glyph, the copy rhythm and the CTA slot.
              size="inline" (24px own air) rather than "page" (56): the wrapper's
              flex:1 centering already supplies the page air, and "page" would
              open a 56px hole between the icon and the title. */}
                          <EmptyState
                            size="inline"
                            icon="albums-outline"
                            title={
                              pickerItems.length
                                ? t("menu.title.vaultSwitcher")
                                : t("home.noKaata.title")
                            }
                            subtitle={pickerItems.length ? undefined : t("home.noKaata.subtitle")}
                            action={
                              <>
                                {pickerItems.map((item) => (
                                  <Button
                                    key={item.id}
                                    label={item.name}
                                    variant="secondary"
                                    icon={
                                      isLimitedVault(item.id)
                                        ? "lock-closed-outline"
                                        : "albums-outline"
                                    }
                                    onPress={() => {
                                      if (!openLimited(item.id)) setVaultPickerVisible(true);
                                    }}
                                  />
                                ))}
                                <Button
                                  label={t("home.noKaata.create")}
                                  onPress={() => router.push("/vault/new")}
                                />
                                {/* PARKED (mesh): "Join an existing kaata" opened the offline QR scan
                    (vault/pair-scan), parked with the rest of mesh. Joining online
                    happens by opening an invite link (kaata://invite/<token>). Re-add
                    when mesh ships again.
                <Pressable
                  onPress={() => router.push("/vault/pair-scan")}
                  accessibilityRole="button"
                  style={({ pressed }) => [styles.noKaataLink, pressed && { opacity: 0.6 }]}
                >
                  <Text style={styles.noKaataLinkText}>{t("home.noKaata.join")}</Text>
                </Pressable>
                */}
                                {/* The archived link rides in `action` WITH the button rather than
                    after the atom, so the two stay one cluster — outside, the
                    atom's bottom padding would drop 24px between them. */}
                                {archivedVaults.length > 0 ? (
                                  <Pressable
                                    onPress={() => router.push("/vault/archived")}
                                    accessibilityRole="button"
                                    style={({ pressed }) => [
                                      styles.noKaataLink,
                                      pressed && { opacity: 0.6 },
                                    ]}
                                  >
                                    <Text style={styles.noKaataLinkText}>
                                      {t("home.noKaata.archived", { count: archivedVaults.length })}
                                    </Text>
                                  </Pressable>
                                ) : null}
                              </>
                            }
                            isRTL={isRTL}
                          />
                        </View>
                      </ScrollView>
                    ) : loaded && loadError && (!currentPeopleScope || allPeople.length === 0) ? (
                      // Load failed with nothing cached to show. Rendering the page here
                      // would show "0" totals — the false data-loss signal this audience
                      // is most sensitive to. A later successful retry clears this.
                      <View style={[styles.loadingFill, { paddingBottom: homeClearance }]}>
                        <Text style={styles.loadErrorText}>{t("home.loadFailed")}</Text>
                        <View style={{ height: 16 }} />
                        <Pressable
                          onPress={() => void load()}
                          accessibilityRole="button"
                          style={({ pressed }) => [
                            styles.loadErrorRetry,
                            primary.fill,
                            pressed && { opacity: 0.85 },
                          ]}
                        >
                          <Text style={styles.loadErrorRetryText}>{t("common.tryAgain")}</Text>
                        </Pressable>
                      </View>
                    ) : pendingRows ? (
                      <PendingCustomerRows people={warm.people} layout={warm.rowLayout} searching={searching} />
                    ) : showCustomerList ? (
                      <HomePage
                        key={summaryScopeKey + tab}
                        active={currentPeopleScope && currentVaultScope}
                        direction={balanceFilter}
                        directionSwipeEnabled={
                          !searching && directionControlsEnabled && !keyboardLayoutShown
                        }
                        directionContextKey={JSON.stringify([
                          directionContextKey,
                          customerQuery,
                          effectiveGroup,
                          filterCurrencies,
                        ])}
                        directionCurrencyKey={JSON.stringify(selectedFilterCurrencies)}
                        onDirectionChange={changeSwipedDirection}
                        rowLayout={rowLayout}
                        amountsKnown={amountsKnown}
                        people={activeHomePeople}
                        settledPeople={settledHomePeople}
                        keptPersonIds={choices.keep}
                        rowLabelsAt={labelsAt}
                        hiddenCount={hiddenHomePeople.length}
                        hiddenSection={
                          <HiddenCustomersSection
                            scope={rowOwner}
                            people={hiddenHomePeople}
                            isShared={(person) => choices.hidden.has(person.id)}
                            expanded={hiddenExpanded}
                            disabled={selecting || selectionBusy || !normalCustomerList}
                            busyId={showingId}
                            onToggle={() => {
                              if (!isCurrentHome()) return;
                              setHiddenDisclosure({
                                epoch: settledViewEpoch,
                                expanded: !hiddenExpanded,
                              });
                            }}
                            onOpen={(person) => {
                              if (!isCurrentHome() || selectionBusyRef.current) return;
                              dismissKeyboard();
                              if (currentAmounts(rowOwnerRef.current)) rememberPerson(wholePerson(person), rowOwnerRef.current);
                              router.push({ pathname: "/person/[id]", params: { id: person.id } });
                            }}
                            onShow={(person) => void showHidden(person)}
                          />
                        }
                        settledExpanded={settledExpanded}
                        onToggleSettled={() => {
                          if (
                            !isCurrentHome() ||
                            settledViewOwner.current.epoch !== settledViewEpoch ||
                            homeInteraction.current.selecting ||
                            homeInteraction.current.confirming ||
                            selectionBusyRef.current
                          )
                            return;
                          setSettledDisclosure((previous) => ({
                            epoch: settledViewEpoch,
                            expanded: !(previous.epoch === settledViewEpoch
                              ? previous.expanded
                              : customerQuery.trim().length > 0),
                          }));
                        }}
                        allPeople={visibleAllPeople}
                        summary={
                          searching ? null : (
                            <>
                              <View
                                collapsable={false}
                                style={!amountsKnown && { opacity: 0 }}
                                pointerEvents={amountsKnown ? "auto" : "none"}
                                accessibilityElementsHidden={!amountsKnown}
                                importantForAccessibility={amountsKnown ? "auto" : "no-hide-descendants"}
                              >
                              <HomeBalanceSummary
                                key={summaryScopeKey + "-balance"}
                                people={amountsKnown ? visibleAllPeople : EMPTY_PEOPLE}
                                balances={visibleBalances}
                                currency={selectedCurrency}
                                gold={
                                  gold.active && !!gold.account && gold.account === activeAccountId
                                }
                                searchOpen={keyboardLayoutShown}
                                direction={balanceFilter}
                                currencyFilter={currencyFilter}
                                onDirectionChange={changeBalanceDirection}
                                interactionEnabled={directionControlsEnabled}
                                active={
                                  currentPeopleScope &&
                                  currentVaultScope &&
                                  !filtersExpanded &&
                                  !selecting
                                }
                              />
                              </View>
                              {showSafety && activeVaultId ? (
                                <HomeSafetyLine key={summaryScopeKey} vault={activeVaultId} />
                              ) : null}
                              {canOfferPersonalBackup && activeVaultId ? (
                                <HomePersonalBackupOffer
                                  key={JSON.stringify([activeAccountId, activeVaultId, caps.role])}
                                  accountId={activeAccountId}
                                  activeVaultId={activeVaultId}
                                  ownsActiveVault={caps.role === "owner"}
                                  vaults={vaults}
                                  visible={showPersonalBackupOffer}
                                />
                              ) : null}
                              {showHomeExtras && spaceForAds.button ? (
                                <SponsorSlot
                                  space={<SponsorButtonSpace />}
                                  cut={gold.active || sponsorCut}
                                  rest={listRest}
                                >
                                  {sponsorship?.button.enabled ? (
                                    <SponsorButton
                                      {...sponsorship.button}
                                      interactive={sponsorshipInteractive}
                                      canPress={listRest.canPress}
                                    />
                                  ) : null}
                                </SponsorSlot>
                              ) : null}
                            </>
                          )
                        }
                        filtered={
                          customerQuery.trim().length > 0 ||
                          effectiveGroup !== "all" ||
                          balanceFilter !== "all" ||
                          !!currencyFilter
                        }
                        controls={
                          <>
                            {shortcuts.length > 0 &&
                              shortcuts.map((person) => (
                                <Pressable
                                  key={person.id}
                                  testID={`search-existing-customer-${person.id}`}
                                  accessibilityRole="button"
                                  disabled={controlsDisabled || headerActionsDisabled}
                                  onPress={() => {
                                    if (
                                      !isCurrentHome() ||
                                      tabRef.current !== "search" ||
                                      homeInteraction.current.shortcuts !== shortcuts ||
                                      headerInteraction.current.disabled ||
                                      filtersExpandedRef.current
                                    )
                                      return;
                                    dismissKeyboard();
                                    if (currentAmounts(rowOwnerRef.current)) rememberPerson(wholePerson(person), rowOwnerRef.current);
                                    router.push({
                                      pathname: "/person/[id]",
                                      params: { id: person.id },
                                    });
                                  }}
                                  style={({ pressed }) => [
                                    styles.newCustomer,
                                    rowDir(isRTL),
                                    pressed && { opacity: 0.6 },
                                  ]}
                                >
                                  <View style={{ flex: 1 }}>
                                    <Text style={[styles.newCustomerLabel, textDir(isRTL)]}>
                                      {person.name}
                                    </Text>
                                    <Text style={[styles.existingCustomerHint, textDir(isRTL)]}>
                                      {[
                                        t("peopleSearch.existing"),
                                        inviteHints.get(person.id),
                                        customerReference(person, codes),
                                      ]
                                        .filter(Boolean)
                                        .join(" · ")}
                                    </Text>
                                  </View>
                                  <Ionicons
                                    name={isRTL ? "chevron-back" : "chevron-forward"}
                                    size={18}
                                    color={colors.textSubtle}
                                  />
                                </Pressable>
                              ))}
                            {searchActionsInList ? searchActions : null}
                            {inlineControls}
                          </>
                        }
                        renderFirstCustomerRow={
                          showHomeExtras && bannerSpace
                            ? (hasFollowingRows, checkVisibility) => (
                                <SponsorSlot
                                  key="sponsor"
                                  space={<SponsorBannerSpace shape={bannerSpace} separated={hasFollowingRows} />}
                                  cut={gold.active || sponsorCut}
                                  rest={listRest}
                                >
                                  {sponsorship && matchesSpace ? (
                                    <SponsorBanner
                                      slides={sponsorSlides}
                                      rotationSeconds={sponsorship.banner.rotation_seconds}
                                      separated={hasFollowingRows}
                                      interactive={sponsorshipInteractive}
                                      canPress={listRest.canPress}
                                      confirmed={sponsorshipValidated}
                                      confirm={confirmSponsorship}
                                      seen={seenBanners}
                                      viewport={homeScrollRef}
                                      bottomClearance={homeClearance}
                                      checkVisibility={checkVisibility}
                                    />
                                  ) : null}
                                </SponsorSlot>
                              )
                            : undefined
                        }
                        discoveryActive={
                          shortcuts.length > 0 ||
                          discoveryActive ||
                          (searching && !listFiltered && (canCreate || !customerQuery.trim()))
                        }
                        namesakeIds={namesakeIds}
                        codes={codes}
                        friendPersonIds={discoveryActive ? peopleSearch.friendPersonIds : undefined}
                        goldPersonIds={
                          discoveryActive ? peopleSearch.matches?.goldPersonIds : undefined
                        }
                        onKaataPersonIds={
                          searching
                            ? (peopleSearch.matches?.onKaataPersonIds ?? EMPTY_PERSON_IDS)
                            : undefined
                        }
                        discovery={
                          searching ? (
                            <>
                              {canCreate && !selecting && (
                                <DeviceContactResults
                                  key={homeScrollScope}
                                  enabled={
                                    focused &&
                                    !controlsDisabled &&
                                    !headerActionsDisabled &&
                                    !allKaatas
                                  }
                                  people={visibleAllPeople}
                                  query={customerQuery}
                                  shownPersonIds={
                                    shortcuts.length
                                      ? new Set([...selectableIds, ...shortcuts.map((p) => p.id)])
                                      : selectableIds
                                  }
                                  directoryPhone={peopleSearch.matches?.directoryPhone}
                                  onPick={(contact) => void addCustomer(contact)}
                                  onExisting={(id) => {
                                    const person = visibleAllPeople.find((p) => p.id === id);
                                    if (!addIsCurrent() || !person) return;
                                    dismissKeyboard();
                                    if (currentAmounts(rowOwnerRef.current)) rememberPerson(wholePerson(person), rowOwnerRef.current);
                                    router.push({ pathname: "/person/[id]", params: { id } });
                                  }}
                                />
                              )}
                              {searchFriends}
                              {directory}
                            </>
                          ) : null
                        }
                        selectionControls={selectionToolbar}
                        selecting={selecting}
                        selectedIds={selectedIds}
                        selectionBusy={selectionBusy}
                        scrollRef={homeScrollRef}
                        listRest={listRest}
                        refreshControl={refreshControl}
                        scrollScope={homeScrollScope}
                        initialScrollY={homeScrollPosition.offset}
                        dockScroll={searching ? undefined : tabMotion.dockScroll}
                        onScrollOffset={(offset) => {
                          homeScrollPosition.offset = offset;
                        }}
                        creditByPerson={creditByPerson}
                        pinnedPersonIds={pinnedPersonIds}
                        sharedStatusByPerson={sharedStatusByPerson}
                        inviteHints={inviteHints}
                        bottomClearance={homeClearance}
                        onPersonPress={openPerson}
                        onPersonLongPress={canSelect || canPin ? openHomePersonActions : undefined}
                      />
                    ) : (
                      // Pre-load: spinner instead of the page. Rendering the page before
                      // load() resolves flashed "0" totals + the first-run empty state at
                      // every cold launch — a false "my ledger is gone" signal for a
                      // shopkeeper with a full book.
                      <LoadingSkeleton variant={searching ? "list" : "ledger"} />
                    )}
                    {focused && loaded ? <ToastHost bottom={homeClearance + TOAST_GAP} /> : null}
                  </View>
                  {searching && !(allKaatas && boundWithoutSession) ? (
                    <SearchKeyboardFooter
                      testID="search-footer"
                      style={styles.searchFooter}
                      closedPadding={insets.bottom + 8}
                      openPadding={8}
                      keyboardShown={keyboardLayoutShown}
                      onLayout={updateFilterAnchor}
                    >
                      {searchField}
                    </SearchKeyboardFooter>
                  ) : null}
                </SearchKeyboardFrame>
              </>
            </KeptTab>
          </BlurTargetView>
          {showFind && (
            <FloatingAddButton
              testID="home-find-add"
              label={findAddLabel ? t("home.findAdd") : labels.search}
              accessibilityLabel={findAddLabel ? t("home.findAdd.accessibility") : labels.search}
              iconName={findAddLabel ? "add" : "search-outline"}
              onPress={() => selectTab("search")}
              bottomClearance={tabBarHeight}
            />
          )}
          {dockReady && !searchPage && !keyboardLayoutShown && selectedTab !== "notifications" && (
            <View
              testID="home-tab-dock"
              pointerEvents="box-none"
              style={[styles.tabDock, { left: insets.left, right: insets.right }]}
            >
              <HomeTabBar
                useCase={useCase}
                motion={tabMotion}
                active={selectedTab}
                scope={homeRequest}
                picture={sessionUser?.picture_url}
                gravatar={gravatar}
                profileName={sessionUser?.name || sessionUser?.email || self?.name}
                profileGold={!!sessionUser && gold.active && gold.account === activeAccountId}
                showDashboard={fullBook}
                showTransactions={showTransactions}
                transactionsPending={transactionsPending}
                onSelect={selectTab}
                bottomInset={insets.bottom}
                blurTarget={tabBlurTargetRef}
              />
            </View>
          )}
          {!browsing && focused && loaded ? (
            <ToastHost
              bottom={
                keyboardLayoutShown
                  ? undefined
                  : bottomClearance +
                    TOAST_GAP +
                    ((tab === "transactions" && caps.canCreate) || tab === "inventory"
                      ? FLOATING_ADD_CLEARANCE
                      : 0)
              }
            />
          ) : null}
        </SafeAreaView>
      </BlurTargetView>
      {notificationDropdown.popup}
      <HomeFilterPopover
        below={false}
        visible={filtersVisible}
        contextKey={homeScrollScope}
        anchor={filterAnchor}
        viewport={filterViewport}
        blurTarget={filterBlurTargetRef}
        disabled={controlsDisabled}
        keyboardVisible={keyboardShown}
        onDismissKeyboard={dismissKeyboard}
        onDismiss={() => {
          if (isCurrentHome() && !selectionBusyRef.current) setFiltersExpanded(false);
        }}
        renderToggle={({ onPress, disabled }) => (
          <Pressable
            testID="home-filter-close-toggle"
            accessibilityRole="button"
            accessibilityLabel={t("customers.listOptions")}
            accessibilityState={{ expanded: true, selected: listCustomized, disabled }}
            disabled={disabled}
            onPress={onPress}
            style={[styles.filterButton, primary.solid, styles.filterCloseToggle]}
          >
            <Ionicons name="options-outline" size={icon.row} color={colors.textInverted} />
          </Pressable>
        )}
      >
        {filterContent}
      </HomeFilterPopover>

      <ConfirmDialog
        visible={
          !!missingBooks &&
          !headerActionsDisabled &&
          !notificationDropdownVisible &&
          missingBooks.accountId === activeAccountId
        }
        title={t("home.missingBooksTitle")}
        description={t("home.missingBooksDescription", { count: missingBooks?.count ?? 0 })}
        confirmLabel={t("home.downloadBooks")}
        onCancel={() => {
          if (offerRef.current === missingBooks) showMissingBooks(null);
        }}
        onConfirm={() => {
          if (!missingBooks || offerRef.current !== missingBooks || !isHomeScopeCurrent()) return;
          showMissingBooks(null);
          if (missingBooks.accountId === getSessionAccountIdSync()) void refreshHome(missingBooks);
        }}
      />

      <ConfirmDialog
        visible={selecting && confirmRemoveIds !== null && belongsToOpenKaata(selectionPrompt?.review.scope)}
        scrollable
        confirmDisabled={selectionBusy || !!selectionPrompt?.review.missing.length}
        {...selectionQuestion}
        guarded
        onCancel={() => {
          if (
            !isCurrentHome() ||
            selectionBusyRef.current ||
            confirmingIdsRef.current !== confirmRemoveIds ||
            confirmationVersion !== selectionConfirmationVersion.current
          )
            return;
          selectionConfirmationVersion.current++;
          setConfirmRemoveIds(null);
        }}
        onConfirm={() => {
          if (
            !isCurrentHome() ||
            selectionBusyRef.current ||
            confirmRemoveIds === null ||
            confirmingIdsRef.current !== confirmRemoveIds ||
            confirmationVersion !== selectionConfirmationVersion.current
          )
            return;
          selectionConfirmationVersion.current++;
          void removeSelected(true);
        }}
      />

      <BottomSheet
        visible={currentPeopleScope && sheetFor !== null && customerActions.length > 0}
        title={sheetFor ? actionName(sheetFor) : undefined}
        onDismiss={() => {
          if (isCurrentHome()) setSheetFor(null);
        }}
        actions={customerActions}
      />

      {/* Only when something was written that this list did not know about yet. */}
      <ConfirmDialog
        visible={confirmDeleteFor !== null && canSelect && belongsToOpenKaata(singlePrompt?.review.scope)}
        scrollable
        confirmDisabled={!!singlePrompt?.review.missing.length}
        {...singleQuestion}
        guarded
        onConfirm={() => {
          const target = confirmDeleteFor;
          if (
            !isCurrentHome() ||
            !canSelectRef.current ||
            !target ||
            singleDeleteRef.current !== target ||
            !homeInteraction.current.people.has(target.id)
          )
            return;
          void removeCustomer(target, true);
        }}
        onCancel={() => {
          if (!isCurrentHome() || singleDeleteRef.current !== confirmDeleteFor) return;
          singleDeleteRef.current = null;
          setConfirmDeleteFor(null);
        }}
      />

      {/* Phase 7 D-TOP-LEFT-SWITCHER — vault switcher sheet, opened by
          tapping the kaata name in the header. Sole source of truth for
          the vault list is `vaults` loaded in load(); ProfileSettingsSheet
          consumes the same array. */}
      <VaultPickerSheet
        visible={vaultPickerVisible}
        activeVaultId={activeVaultId}
        accountId={activeAccountId}
        vaults={pickerItems}
        prepared={pickerRights}
        deleted={archivedVaults}
        onSelectVault={switchKaata}
        onAddVault={() => router.push("/vault/new")}
        onEdit={editKaata}
        onChanged={load}
        onDismiss={() => setVaultPickerVisible(false)}
      />

      {/* Phase 5.1 — first-time-only battery optimization exemption
          prompt. Shown when the user toggles Nearby sync on for the first
          time on Android. We can't programmatically request the exemption
          (Play Store policy), so we deep-link to system Settings on Confirm.
          On Skip we DO NOT enable Nearby sync — the dialog title is phrased
          as an additive permission ask, so the user's expectation when
          tapping Skip is "don't do it" not "do it without the permission".
          The user can re-toggle later and the prompt won't re-appear
          (markBatteryExemptionPrompted is called on both paths). */}
      <ConfirmDialog
        visible={batteryDialogOpen}
        title={t("menu.battery.title")}
        description={t("menu.battery.description")}
        confirmLabel={t("menu.battery.confirm")}
        cancelLabel={t("menu.battery.skip")}
        onConfirm={async () => {
          setBatteryDialogOpen(false);
          await markBatteryExemptionPrompted();
          setShopModeBusy(true);
          try {
            await setAppMeta("shop_mode_enabled", "1");
            setShopModeEnabled(true);
            // ONE toggle: enable the native background engine + seed too.
            await applyFullSync(true);
            // Fire the REAL Doze-exemption dialog (Briar parity). Without the OS
            // whitelist, hostile OEMs kill the process on swipe before the FGS can
            // revive — the load-bearing fix for "the notification doesn't persist".
            // Falls back to the settings deep-link if the intent can't be fired.
            const ok = await requestBatteryExemption().catch(() => false);
            if (!ok) {
              await Linking.openSettings().catch(() => {
                /* user can navigate manually */
              });
            }
          } finally {
            setShopModeBusy(false);
          }
          // After the battery step, the OEM autostart screen (MIUI/EMUI) is the
          // remaining real-world killer — prompt once on devices that have it.
          if (await shouldPromptOemAutostart()) setOemDialogOpen(true);
        }}
        onCancel={async () => {
          setBatteryDialogOpen(false);
          await markBatteryExemptionPrompted();
          // Leave Nearby sync off if the user skips this step.
        }}
      />

      {/* OEM autostart / protected-apps (MIUI/EMUI/ColorOS…) — the killer the Doze
          whitelist doesn't stop. Shown once after the battery step on devices that
          have such a screen. We can't detect whether the user granted it (unlike
          battery), so we just open the screen and mark prompted either way. */}
      <ConfirmDialog
        visible={oemDialogOpen}
        title={t("menu.oemAutostart.title")}
        description={t("menu.oemAutostart.description")}
        confirmLabel={t("menu.oemAutostart.confirm")}
        cancelLabel={t("menu.battery.skip")}
        onConfirm={async () => {
          setOemDialogOpen(false);
          await markOemAutostartPrompted();
          await openOemAutostartSettings().catch(() => false);
        }}
        onCancel={async () => {
          setOemDialogOpen(false);
          await markOemAutostartPrompted();
        }}
      />

      {/* BLE permission permanently denied ("Don't ask again") — the OS
          suppresses further permission dialogs, so the only recovery is
          system settings. Reuses the same copy MeshController's rationale
          flow shows for this state. */}
      <ConfirmDialog
        visible={bleSettingsDialogOpen}
        title={t("menu.ble.permDenied.title")}
        description={t("menu.ble.permDenied.body")}
        confirmLabel={t("menu.ble.permDenied.openSettings")}
        cancelLabel={t("menu.ble.permDenied.cancel")}
        onConfirm={() => {
          setBleSettingsDialogOpen(false);
          void Linking.openSettings().catch(() => {
            /* user can navigate manually */
          });
        }}
        onCancel={() => setBleSettingsDialogOpen(false)}
      />

      {/* UX critique #6 — sign-out confirmation. The body interpolates
          the current email when known so the user knows which account
          they're exiting; falls back to a generic phrasing when only
          a local session exists (shouldn't happen in practice — the
          row only renders when signedInUser is set — but the fallback
          keeps the t() call total). */}
      <ConfirmDialog
        visible={signOutConfirm}
        title={t("menu.account.signOut.confirm.title")}
        description={[
          signOutWarning,
          sessionUser?.email
            ? t("menu.account.signOut.confirm.body", { email: sessionUser.email })
            : t("menu.account.signOut.confirm.bodyGeneric"),
        ].filter(Boolean).join("\n\n")}
        confirmLabel={t("menu.account.signOut.confirm.cta")}
        destructive
        onConfirm={async () => {
          setSignOutConfirm(false);
          // Sign-out hits the backend + clears the session + reloads; show the
          // overlay so the screen doesn't look frozen.
          setSigningOut(true);
          try {
            await signOut();
            await load();
            setTimeout(() => toast.push(t("menu.account.signOut.toast"), "success"), 240);
          } catch (err) {
            console.warn("[home] signOut failed", err);
            setTimeout(() => toast.push(t("menu.account.signOut.failed"), "error"), 240);
          } finally {
            setSigningOut(false);
          }
        }}
        onCancel={() => setSignOutConfirm(false)}
      />

      {/* Sign-out runs after the settings sheet has closed, so a plain
          overlay can block interaction without another native Modal. */}
      {signingOut ? (
        <View style={styles.authOverlay} pointerEvents="auto">
          <LoadingIndicator size="large" color={colors.textInverted} />
          <Text style={[styles.authOverlayText, textDir(isRTL)]}>
            {t("menu.account.signOut.pending")}
          </Text>
        </View>
      ) : null}
    </View>
  );
}

type GroupFilterChipProps = {
  groupFilterLabel: string | null;
  groupFilterCount: number;
  onClearGroupFilter: () => void;
};

type CustomerScrollProps = {
  scrollRef: React.RefObject<ScrollViewInstance | null>;
  refreshControl: React.ReactElement;
  bottomClearance: number;
};

function GroupFilterChip(props: GroupFilterChipProps) {
  if (!props.groupFilterLabel) return null;
  return (
    <CustomerFilterChip
      label={t(props.groupFilterCount > 1 ? "groups.viewMany" : "groups.view", {
        name: props.groupFilterLabel,
      })}
      clearHint={t("groups.clearFilter")}
      onClear={props.onClearGroupFilter}
    />
  );
}

function CustomerFilterChip(props: { label: string; clearHint: string; onClear: () => void }) {
  const isRTL = useIsRTL();
  return (
    <Pressable
      onPress={props.onClear}
      accessibilityRole="button"
      accessibilityLabel={props.label}
      accessibilityHint={props.clearHint}
      hitSlop={{ top: 6, bottom: 6 }}
      style={({ pressed }) => [
        styles.groupChip,
        rowDir(isRTL),
        pressed && { backgroundColor: colors.bgMuted },
      ]}
    >
      <Text style={[styles.groupChipText, textDir(isRTL)]} numberOfLines={1}>
        {props.label}
      </Text>
      <Ionicons name="close" size={14} color={colors.textSubtle} />
    </Pressable>
  );
}

function HomePage(
  props: CustomerRowsProps &
    CustomerScrollProps & {
      active: boolean;
      allPeople: PersonWithBalance[];
      settledPeople: PersonWithBalance[];
      /** Settled, but they stay in the main list. */
      keptPersonIds: ReadonlySet<string>;
      /** Customers that were put away, in their own fold at the very end. */
      hiddenCount: number;
      hiddenSection: ReactNode;
      settledExpanded: boolean;
      onToggleSettled: () => void;
      filtered: boolean;
      controls: React.ReactNode;
      renderFirstCustomerRow?: (
        hasFollowingRows: boolean,
        checkVisibility: React.RefObject<(() => void) | null>,
      ) => React.ReactNode;
      discovery?: React.ReactNode;
      discoveryActive?: boolean;
      selectionControls: React.ReactNode;
      summary: React.ReactNode;
      scrollScope: string;
      initialScrollY: number;
      listRest: ListRest;
      dockScroll?: DockScroll;
      onScrollOffset: (offset: number) => void;
      direction: CustomerBalanceFilter;
      directionSwipeEnabled: boolean;
      directionContextKey: string;
      directionCurrencyKey: string;
      onDirectionChange: (direction: CustomerBalanceFilter) => void;
    },
) {
  const isRTL = useIsRTL();
  const nativeScrollGesture = useMemo(
    () => Gesture.Native().shouldActivateOnStart(false).disallowInterruption(false),
    [],
  );
  const activePeople = useMemo(
    () =>
      props.allPeople.filter(
        (person) =>
          props.pinnedPersonIds?.has(person.id) ||
          props.keptPersonIds.has(person.id) ||
          !isSettledCustomer(person),
      ),
    [props.allPeople, props.pinnedPersonIds, props.keptPersonIds],
  );
  const firstRowInSettled =
    props.people.length === 0 && props.settledExpanded && props.settledPeople.length > 0;
  const checkVisibility = useRef<(() => void) | null>(null);
  const activeLeadingRow = firstRowInSettled
    ? undefined
    : props.renderFirstCustomerRow?.(props.people.length > 0, checkVisibility);
  const [selectionSize, setSelectionSize] = useState({ scope: props.scrollScope, height: 0 });
  const selectionLayout = useRef({
    scope: props.scrollScope,
    active: Boolean(props.selecting),
    version: 0,
  });
  if (
    selectionLayout.current.scope !== props.scrollScope ||
    selectionLayout.current.active !== Boolean(props.selecting)
  ) {
    selectionLayout.current = {
      scope: props.scrollScope,
      active: Boolean(props.selecting),
      version: selectionLayout.current.version + 1,
    };
  }
  const selectionVersion = selectionLayout.current.version;
  const selectionHeight = selectionSize.scope === props.scrollScope ? selectionSize.height : 0;
  useLayoutEffect(() => {
    props.scrollRef.current?.scrollTo({ y: props.initialScrollY, animated: false });
    props.listRest.layoutChanged();
    // Keep the customer scroll position scoped to the current book and account.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [props.scrollRef, props.scrollScope]);
  return (
    <View
      collapsable={false}
      style={styles.body}
      pointerEvents={props.active ? "auto" : "none"}
      accessibilityElementsHidden={!props.active}
      importantForAccessibility={props.active ? "auto" : "no-hide-descendants"}
    >
      {props.selecting && props.selectionControls ? (
        <View
          testID="home-selection-toolbar"
          style={styles.selectionTop}
          pointerEvents="box-none"
          onLayout={(event) => {
            const { height } = event.nativeEvent.layout;
            if (
              !selectionLayout.current.active ||
              selectionLayout.current.scope !== props.scrollScope ||
              selectionLayout.current.version !== selectionVersion ||
              !Number.isFinite(height) ||
              height <= 0
            )
              return;
            setSelectionSize((previous) =>
              previous.scope === props.scrollScope && previous.height === height
                ? previous
                : { scope: props.scrollScope, height },
            );
          }}
        >
          {props.selectionControls}
        </View>
      ) : null}
      <GestureDetector gesture={nativeScrollGesture}>
        <ScrollView
          key={props.scrollScope}
          ref={props.scrollRef}
          refreshControl={props.refreshControl}
          style={styles.body}
          scrollEnabled={props.active}
          scrollIndicatorInsets={{ bottom: props.bottomClearance }}
          directionalLockEnabled
          bounces
          alwaysBounceVertical
          overScrollMode="always"
          stickyHeaderIndices={[1]}
          onLayout={() => {
            props.listRest.layoutChanged();
            checkVisibility.current?.();
          }}
          onContentSizeChange={() => {
            props.listRest.layoutChanged();
            checkVisibility.current?.();
          }}
          onTouchStart={() => props.listRest.held(true)}
          onTouchEnd={() => props.listRest.held(false)}
          onTouchCancel={() => props.listRest.held(false)}
          onScrollBeginDrag={(event) => {
            props.listRest.layoutChanged();
            props.dockScroll?.onScrollBeginDrag(event);
          }}
          onMomentumScrollEnd={props.listRest.layoutChanged}
          onScrollEndDrag={(event) => {
            props.listRest.layoutChanged();
            props.dockScroll?.onScrollEndDrag(event);
          }}
          onScroll={(event) => {
            if (props.active) {
              props.onScrollOffset(Math.max(0, event.nativeEvent.contentOffset.y));
              props.dockScroll?.onScroll(event);
            }
            checkVisibility.current?.();
          }}
          scrollEventThrottle={props.dockScroll?.scrollEventThrottle ?? 64}
          keyboardShouldPersistTaps="always"
          keyboardDismissMode={Platform.OS === "ios" ? "interactive" : "on-drag"}
          contentContainerStyle={{
            flexGrow: 1,
          }}
        >
          <View
            collapsable={false}
            testID="home-balance-section"
            onLayout={({ nativeEvent }) => {
              props.listRest.layoutChanged();
              if (props.rowLayout && !props.selecting && props.amountsKnown)
                props.rowLayout.header = nativeEvent.layout.height;
            }}
            style={[styles.topSection, props.selecting && styles.hiddenBalanceSection]}
            pointerEvents={props.selecting ? "none" : "auto"}
            accessibilityElementsHidden={Boolean(props.selecting)}
            importantForAccessibility={props.selecting ? "no-hide-descendants" : "auto"}
          >
            {props.summary}
          </View>
          {/* Only the divider pins beneath navigation after the cards scroll away. */}
          <View
            testID="home-nav-divider"
            style={[styles.navDivider, props.selecting && styles.hiddenBalanceSection]}
            pointerEvents="none"
            accessible={false}
          />
          <HomeBalanceFilterSwipe
            testID="home-customer-content"
            enabled={props.active && props.directionSwipeEnabled}
            contextKey={props.directionContextKey}
            currencyKey={props.directionCurrencyKey}
            direction={props.direction}
            nativeGesture={nativeScrollGesture}
            onDirectionChange={props.onDirectionChange}
            style={[
              styles.customerContent,
              {
                paddingTop: props.selecting ? selectionHeight + 12 : 12,
                paddingBottom: 24 + props.bottomClearance,
              },
            ]}
          >
            {props.controls}
            {props.discoveryActive &&
            (props.people.length > 0 || props.settledPeople.length > 0) ? (
              <Text style={[styles.localSearchLabel, textDir(isRTL)]}>
                {t("peopleSearch.local")}
              </Text>
            ) : null}
            {Platform.OS === "android" || props.people.length > 0 || activeLeadingRow ? (
              <CustomerRows
                key="active"
                {...props}
                leadingRow={activeLeadingRow}
                retained={{ scope: props.scrollScope, people: activePeople }}
                startAt={props.initialScrollY}
                showDirection
              />
            ) : null}
            {!props.discoveryActive &&
            props.people.length === 0 &&
            props.settledPeople.length === 0 &&
            props.hiddenCount === 0 ? (
              <EmptyState
                title={t(props.filtered ? "customers.noResults" : "home.empty.title")}
                subtitle={props.filtered ? undefined : t("home.empty.subtitle")}
                isRTL={isRTL}
              />
            ) : null}
            <SettledAccountsSection
              count={props.settledPeople.length}
              expanded={props.settledExpanded}
              onToggle={props.onToggleSettled}
              disabled={props.selecting || props.selectionBusy || !props.active}
            >
              <CustomerRows
                key="settled"
                {...props}
                people={props.settledPeople}
                leadingRow={
                  firstRowInSettled
                    ? props.renderFirstCustomerRow?.(true, checkVisibility)
                    : undefined
                }
                showDirection
                separated={props.people.length > 0}
              />
            </SettledAccountsSection>
            {props.hiddenSection}
            {props.discovery}
          </HomeBalanceFilterSwipe>
        </ScrollView>
      </GestureDetector>
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: colors.bgDefault },
  body: { flex: 1, minHeight: 0 },
  topSection: {
    flexShrink: 0,
    backgroundColor: colors.bgDefault,
  },
  navDivider: { height: StyleSheet.hairlineWidth, backgroundColor: colors.borderDefault },
  customerContent: { flexGrow: 1, minHeight: 0 },
  localSearchLabel: {
    ...typography.bodySm,
    color: colors.textSubtle,
    paddingHorizontal: 16,
    paddingVertical: 8,
  },
  authOverlay: {
    ...StyleSheet.absoluteFill,
    backgroundColor: "rgba(0,0,0,0.55)",
    alignItems: "center",
    justifyContent: "center",
    gap: 16,
    zIndex: 100,
  },
  authOverlayText: {
    fontSize: 15,
    fontFamily: fonts.sansMedium,
    color: colors.textInverted,
    textAlign: "center",
    paddingHorizontal: 32,
  },
  header: {
    paddingHorizontal: HEADER_GUTTER,
    paddingVertical: 8,
    minHeight: 60,
  },
  headerRow: {
    gap: HEADER_GAP,
    minHeight: TOUCH_MIN,
    alignItems: "center",
  },
  headerSpacer: { flex: 1 },
  stackedHeader: { gap: 4 },
  headerSwitcherRow: { justifyContent: "flex-end" },
  tabTitle: { ...typography.heading, color: colors.textEmphasis, flexShrink: 0 },
  // Keep the switcher tappable only around the name and chevron.
  headerTitleBlock: {
    minWidth: 0,
    flexShrink: 1,
    minHeight: Math.max(40, sansLineHeight(28, 32)),
    alignItems: "center",
  },
  kaataButton: {
    minHeight: Math.max(44, sansLineHeight(20, 26) + 14),
    gap: 4,
    minWidth: TOUCH_MIN,
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderWidth: 1,
    borderColor: colors.borderDefault,
    borderRadius: 14,
    backgroundColor: colors.bgDefault,
  },
  kaataButtonPressed: {
    backgroundColor: colors.bgMuted,
    borderColor: colors.borderEmphasis,
  },
  kaataButtonTitle: {
    fontFamily: fonts.sansSemi,
    fontSize: 18,
    lineHeight: sansLineHeight(18, 24),
    letterSpacing: 0,
  },
  // Display title — 28px bold with -0.5 letter-spacing. Deliberately
  // NOT -0.7 (the SF Pro Display target) because Vazirmatn's Latin
  // metrics collapse on letter pairs like "mn"/"rn" at that tightness;
  // -0.5 still reads as a deliberate display setting without the
  // kerning artifacts. lineHeight 32 hugs the cap height plus a hair
  // of breathing room. includeFontPadding:false strips Android's
  // invisible glyph padding so the title aligns pixel-perfect with
  // the header actions.
  headerTitle: {
    // typography.display IS this style's old triple verbatim — 28 / sansBold /
    // sansLineHeight(28, 32) — so spreading the token is pixel-identical and
    // just stops the app's largest text from re-typing the scale. The 32 hugs
    // the cap height on Android (includeFontPadding:false trims the font's
    // padding); iOS is floored at Vazirmatn's natural height by the helper —
    // see the lineHeight invariant in lib/fonts.ts. This was the first reported
    // clip site (iPhone: shop name sliced at the top). headerTitleBlock's
    // minHeight above still spells sansLineHeight(28, 32) out longhand because
    // it needs the NUMBER for a layout reserve, not a text style.
    ...typography.display,
    flexShrink: 1,
    color: colors.textEmphasis,
    // NO letterSpacing, and deliberately NOT trackingSafe(isRTL) either: this
    // renders the shopkeeper's OWN shop name, typed by them. An Afghan
    // shopkeeper running the app in English very often names their shop in
    // Persian script, so gating tracking on the app's locale would still
    // shred it. It is also the largest text in the app and on screen at every
    // single launch — the most expensive possible place to get this wrong.
    includeFontPadding: false,
  },
  // Read-only badge in the header (viewer on a shared kaata).
  readOnlyBadge: {
    maxWidth: "25%",
    flexDirection: "row",
    alignItems: "center",
    gap: 3,
    paddingHorizontal: 7,
    paddingVertical: 3,
    borderRadius: 999,
    backgroundColor: colors.bgMuted,
  },
  readOnlyBadgeText: {
    flexShrink: 1,
    fontSize: 11,
    fontFamily: fonts.sansMedium,
    color: colors.textSubtle,
  },
  groupChip: {
    alignItems: "center",
    gap: 6,
    maxWidth: "100%",
    minWidth: 0,
    flexShrink: 1,
    minHeight: 32,
    paddingHorizontal: 12,
    borderRadius: 16,
    borderWidth: 1,
    borderColor: colors.borderDefault,
    backgroundColor: colors.bgDefault,
  },
  groupChipText: {
    flexShrink: 1,
    fontFamily: fonts.sansMedium,
    fontSize: 13,
    color: colors.textDefault,
  },
  loadingFill: { flex: 1, alignItems: "center", justifyContent: "center" },
  // No-kaatas empty state (fresh account / after leaving the last kaata).
  noKaataWrap: {
    flex: 1,
    alignItems: "center",
    justifyContent: "center",
    paddingHorizontal: 32,
  },
  // noKaataTitle / noKaataSub / noKaataBtnWrap are GONE — the title + subtitle
  // are EmptyState's now (15/13 instead of this screen's private 18/14), and the
  // CTA sits in its `action` slot, so the stretch wrapper has nothing to stretch.
  noKaataLink: { paddingVertical: 12 },
  noKaataLinkText: {
    fontSize: 14,
    fontFamily: fonts.sansMedium,
    color: colors.textSubtle,
    textAlign: "center",
  },
  loadErrorText: {
    fontSize: 14,
    fontFamily: fonts.sansRegular,
    color: colors.textSubtle,
    textAlign: "center",
    paddingHorizontal: 32,
  },
  loadErrorRetry: {
    paddingHorizontal: 22,
    paddingVertical: 12,
    borderRadius: 8,
  },
  loadErrorRetryText: {
    fontSize: 14,
    fontFamily: fonts.sansSemi,
    color: colors.textInverted,
  },
  tabDock: { position: "absolute", bottom: 0 },
  scanButton: { minWidth: 44, height: 44, alignItems: "center", justifyContent: "center" },
  searchActions: {
    marginHorizontal: 16,
    marginBottom: 6,
    gap: 8,
    alignItems: "center",
    justifyContent: "flex-end",
  },
  newCustomerAction: {
    flex: 1,
    minWidth: 0,
    gap: 10,
    minHeight: 48,
    paddingVertical: 8,
    alignItems: "center",
  },
  newCustomer: {
    marginHorizontal: 16,
    gap: 10,
    minHeight: 48,
    alignItems: "center",
    marginBottom: 6,
  },
  newCustomerLabel: { ...typography.labelBold, flexShrink: 1, color: colors.textEmphasis },
  existingCustomerHint: { ...typography.bodySm, color: colors.textSubtle },
  noBookSearch: { flexGrow: 1, paddingBottom: 24 },
  inlineControls: { marginHorizontal: 16, marginBottom: 12 },
  filterChipRow: { flexWrap: "wrap", alignItems: "center", gap: 8, width: "100%" },
  searchFooter: {
    flexShrink: 0,
    paddingTop: 8,
    paddingHorizontal: 16,
    backgroundColor: colors.bgDefault,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: colors.borderDefault,
  },
  searchRow: { gap: 8, alignItems: "center" },
  searchField: {
    flex: 1,
    minWidth: 0,
    minHeight: 46,
    paddingHorizontal: 12,
    gap: 8,
    borderRadius: 14,
    alignItems: "center",
    backgroundColor: colors.bgMuted,
  },
  searchInput: {
    flex: 1,
    minWidth: 0,
    minHeight: 46,
    paddingVertical: 8,
    fontSize: 15,
    fontFamily: fonts.sansRegular,
    color: colors.textDefault,
  },
  filterButton: {
    width: 44,
    height: 44,
    borderRadius: 22,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: colors.bgDefault,
  },
  filterCloseToggle: { width: "100%", height: "100%" },
  resultsHeading: {
    marginTop: 4,
    alignItems: "center",
    justifyContent: "space-between",
    columnGap: 12,
  },
  filterCount: { fontSize: 12, fontFamily: fonts.sansRegular, color: colors.textSubtle },
  resultCount: {
    flexShrink: 1,
    fontSize: 13,
    fontFamily: fonts.sansRegular,
    color: colors.textSubtle,
  },
  clearLabel: {
    fontSize: 13,
    fontFamily: fonts.sansSemi,
    color: colors.textDefault,
    paddingVertical: 8,
  },
  selectionTop: {
    position: "absolute",
    top: 0,
    left: 0,
    right: 0,
    paddingHorizontal: 16,
    paddingTop: 8,
    zIndex: 5,
    overflow: "visible",
  },
  hiddenBalanceSection: { display: "none" },
  keyboardDismiss: {
    width: 44,
    height: 44,
    borderRadius: 22,
    borderWidth: 1,
    borderColor: colors.borderDefault,
    backgroundColor: colors.bgDefault,
    alignItems: "center",
    justifyContent: "center",
  },
});
