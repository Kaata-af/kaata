import type { LayoutChangeEvent, ScrollViewInstance, TextInputInstance } from "react-native";
import { Gesture, GestureDetector } from "react-native-gesture-handler";
import { Ionicons } from "@expo/vector-icons";
import * as Crypto from "expo-crypto";
import {
  useFocusEffect,
  useFocusEffect as useRouteFocusEffect,
  useIsFocused,
  useLocalSearchParams,
  useRouter,
} from "expo-router";
import {
  startTransition,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type ComponentProps,
} from "react";
import {
  AppState,
  BackHandler,
  Keyboard,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  useWindowDimensions,
  View,
} from "react-native";
import { SafeAreaView, useSafeAreaInsets } from "react-native-safe-area-context";
import { LoadingIndicator } from "../../components/LoadingIndicator";
import { LoadingSkeleton } from "../../components/LoadingSkeleton";
import { TallyDateFilterSheet } from "../../components/TallyDateFilterSheet";
import { BottomSheet, type SheetAction } from "../../components/BottomSheet";
import { ExportSheet } from "../../components/ExportSheet";
import { LiveLinkSheet } from "../../components/LiveLinkSheet";
import { liveLinkCopy } from "../../lib/live-link-copy";
import { Button } from "../../components/Button";
import { Chip } from "../../components/Chip";
import { CombinedTotal } from "../../components/CombinedTotal";
import { ConfirmDialog, DESTRUCTIVE_ARM_MS } from "../../components/ConfirmDialog";
import { EmptyState } from "../../components/EmptyState";
import { TallyHighlight } from "../../components/TallyHighlight";
import { TallyFlowSummary } from "../../components/TallyFlowSummary";
import { CustomerBalanceCarousel } from "../../components/CustomerBalanceCarousel";
import { BalanceCheck } from "../../components/BalanceCheck";
import { balanceCheckCopy } from "../../lib/balance-check";
import { BalanceCard, BalanceHeadline } from "../../components/BalanceCard";
import { HomeBalanceFilterSwipe } from "../../components/HomeBalanceFilterSwipe";
import { CreditIntentList } from "../../components/CreditIntentList";
import { CreditStatusBadge } from "../../components/CreditStatusBadge";
import { EntryActionPair } from "../../components/EntryActionPair";
import { EntryRow } from "../../components/EntryRow";
import { useTallyPhotos } from "../../lib/use-tally-attachments";
import { CustomerLine } from "../../components/CustomerLine";
import { CustomerNoteCard } from "../../components/CustomerNoteCard";
import { DockNudge } from "../../components/DockNudge";
import { EmptyCustomer } from "../../components/EmptyCustomer";
import { TallyHint } from "../../components/TallyHint";
import { TallyNoteRow, useTallyNotes, type NoteAction } from "../../components/TallyNotes";
import { useTallyActions } from "../../components/useTallyActions";
import { recordBarButton } from "../../components/RecordActions";
import { SignedOutLine } from "../../components/SignedOutLine";
import { SignInHere } from "../../components/SignInHere";
import { SharedAccountBadge } from "../../components/SharedAccountBadge";
import { SharedDueSetupNudge } from "../../components/SharedDueNotificationNotice";
import { SearchControlSlot } from "../../components/SearchControlSlot";
import { SearchKeyboardFooter, SearchKeyboardFrame } from "../../components/SearchKeyboardMotion";
import { SelectionToolbar } from "../../components/SelectionToolbar";
import { SettledHistoryToggle } from "../../components/SettledHistoryToggle";
import { personCurrencyRows, selectedEntriesByCurrency } from "../../lib/multi-currency-view";
import { getPersonEnabledCurrencies } from "../../lib/person-currency";
import {
  canCancelInvitation,
  combinedSharedAccountStatus,
  invitationFailureKey,
  personSharedAccountStatus,
  sharedAccountLinkStatus,
} from "../../lib/tabs/link-status";
import { useInvitationTime } from "../../lib/tabs/use-invitation-time";
import { canWriteSharedTallies, isNotificationOnlyMode } from "../../lib/tabs/recording-mode";
import { useCustomerGroups } from "../../lib/use-customer-groups";
import { LinkAccountDialog } from "../../components/LinkAccountDialog";
import { OverflowMenu } from "../../components/OverflowMenu";
import { OptionSheet } from "../../components/OptionSheet";
import { WhatsAppMessageEditor } from "../../components/WhatsAppMessageEditor";
import { ToastHost, useToast } from "../../components/Toast";
import { colors, moneyPaper } from "../../lib/colors";
import { customerPinsKey, hiddenSettledCustomersKey, parseCustomerIds } from "../../lib/customer-list";
import { isSettledCustomer } from "../../lib/settled-customers";
import { usePrimary } from "../../lib/primary-theme";
import {
  getCurrentCurrencyCode,
  getCurrencyLabel,
  getCurrencySymbol,
  setCurrentCurrency,
  useCurrency,
} from "../../lib/currency";
import { currencyLine } from "../../lib/currency-lines";
import {
  customerLedgerRead,
  getActiveRelationshipIdForPerson,
  getAppMeta,
  getLocalSelf,
  setAppMeta,
  getPerson,
  getSettlementSummary,
  listEntries,
  listArchivedSharedPeriodsForExport,
  listSettlementBoundaries,
} from "../../lib/db";
import {
  getAccountIdSync,
  getActiveVaultIdSyncMaybe,
  getSessionAccountIdSync,
  isLimitedVault,
  onAccountIdentityChanged,
} from "../../lib/db-tx";
import { resolveAccountIdCandidates } from "../../lib/effective-account";
import {
  hideSharedCustomer,
  readHiddenSharedCustomers,
  showSharedCustomer,
  subscribeHiddenSharedCustomers,
} from "../../lib/hidden-shared-customers";
import {
  appendEntrySettled,
  RoleGateRejectionError,
  SettleNotZeroError,
} from "../../lib/event-log";
import {
  exportPersonStatement,
  savedMessage,
  type ExportDestination,
  type ExportFormat,
  type ExportOptions,
} from "../../lib/export";
import { UnsentHawalaError } from "../../lib/hawala-queue";
import { onLedgerApplied, trackCustomerRead, useLedgerRefresh } from "../../lib/ledger-events";
import { exportFailureMessage } from "../../lib/export-feedback";
import {
  getPersonNoteDetails,
  getPersonNoteHistory,
  type PersonNoteDetails,
} from "../../lib/person-note";
import {
  balanceContribution,
  countsTowardBalance,
  recordedAmount,
} from "../../lib/export/shared-record";
import { bidiIsolate, ltrIsolate, rowDir, textDir, useIsRTL } from "../../lib/direction";
import { fonts } from "../../lib/fonts";
import { formatAmount, formatDate } from "../../lib/format";
import { sumAmounts, toMinorUnits } from "../../lib/money";
import { getEntryActionLabels, useEntryActionPreset } from "../../lib/entry-action-labels";
import { entryRecordedAt } from "../../lib/entry-date";
import { getReducedMotion } from "../../lib/reduced-motion";
import { getLocale, resolveShareLang, t, type LocaleCode } from "../../lib/i18n";
import { formatSettlementDate } from "../../lib/jalali";
import { useCalendar } from "../../lib/calendar";
import {
  BillMediaShareError,
  billSenderName,
  shareKaataCurrenciesViaWhatsApp,
  type WhatsAppShareStage,
} from "../../lib/share";
import { reviewBillMedia, type ApprovedBillMedia } from "../../lib/bill-media";
import { getBillLinksEnabled, getBillPreferences } from "../../lib/bill-link-settings";
import { listTallyNotes, type TallyNote } from "../../lib/tally-notes";
import { filterTallies, filterTalliesByNote, noteSearchTerms } from "../../lib/tally-search";
import {
  filterTalliesByDate,
  formatDateRangeLabel,
  type TallyDateRange,
} from "../../lib/tally-date-filter";
import {
  summarizeTallyFlows,
  type TallyFlowSummary as TallyFlowAmounts,
} from "../../lib/tally-summary";
import {
  DEFAULT_TALLY_LIST_FILTER,
  filterTallyEntries,
  normalizeTallyCurrencies,
  normalizeTallyListFilter,
  sortTallyEntries,
  swipeTallyDirection,
  toggleTallyCardFilter,
  type TallyDirectionFilter,
  type TallyListFilter,
} from "../../lib/tally-list-filter";
import {
  getTabLink,
  getFinancialTabLinkForPerson,
  listOpenTabLinksForPerson,
  listPreLinkEntries,
  listFailedTabEntries,
  listTabSettlements,
  listScopedTabSettlements,
} from "../../lib/tabs/db";
import { markTabNoticesSeen } from "../../lib/tabs/inbox-reads";
import {
  cancelContactInvitation,
  cancelPendingContactInvitation,
  changeTallyRemoval,
  getPendingContactGroupSettings,
  regenerateInviteLink,
  TabAuthUnavailableError,
  TabClosedError,
  TabPermissionError,
  unlinkContact,
  settleSharedTab,
} from "../../lib/tabs/link";
import { onTabApplied, requestTabSync, watchTab } from "../../lib/tabs/sync";
import { TabApiError, TabInputError, TabReviewFinalError } from "../../lib/tabs/errors";
import { applyEventMutex } from "../../lib/projection";
import type { TabLink, TabSettlement } from "../../lib/tabs/types";
import { afterSharedSettlement, sharedHistory, visibleTally } from "../../lib/tabs/chapters";
import { leftAfterEach } from "../../lib/running-balance";
import { icon, radius, TOUCH_MIN, typography } from "../../lib/tokens";
import { peekVaultAction, useActiveVaultWriteCaps } from "../../lib/use-vault-role";
import { useMembersCount } from "../../lib/use-vault-summary";
import { useSlow } from "../../lib/use-slow";
import { openedScrollTarget, tallyScrollTarget } from "../../lib/tally-viewport";
import { compareTallyReviews, type ReviewSnapshot } from "../../lib/tally-review-feedback";
import { onCustomerSaved, peekSavedEntry, takeSavedEntry } from "../../lib/recent-entry";
import { periodLinks } from "../../lib/customer-accounts";
import { prepareCustomerCredit } from "../../lib/customer-credit";
import {
  readCustomerDetails,
  rightsOf,
  type CustomerAccess,
  type CustomerDetails,
} from "../../lib/customer-details";
import { balanceStandsAlone, lastVisit, rememberVisit } from "../../lib/customer-visit";
import { editText, recordText } from "../../lib/edit-text";
import { firstPerson, rememberPerson } from "../../lib/first-frame";
import { requestOn, type RecordButton } from "../../lib/record-view";
import { wantsTallyHint } from "../../lib/tally-hint";
import { keepPlaces, keysAbove } from "../../lib/tally-place";
import { useSignedOut } from "../../lib/use-signed-out";
import { offers, useTallyPlaces, viewOf } from "../../lib/use-tally-places";
import {
  claimSharedDueOffer,
  firstSharedTally,
  joinedForReminders,
  savedSharedTally,
} from "../../lib/tabs/due-reminder";
import { reminderOwnerScope } from "../../lib/customer-reminders";
import { recurringCopy } from "../../lib/recurring-copy";
import { transferCopy } from "../../lib/transfer-copy";
import { useReminderPing } from "../../lib/use-reminder-ping";
import type { Entry, PersonWithBalance, Self } from "../../lib/types";

// Wording for a failed tab operation (accept / void / unlink / regenerate).
// One mapper so every catch site on this screen agrees: the vault role gate
// reads exactly like the local one (a demoted editor gets the same "view
// only" sentence for a tab tally as for a local one), a closed tab names
// itself, and no credential means "go online" rather than a generic failure.
function tabErrorMessage(err: unknown): string {
  if (
    err instanceof TabApiError &&
    (err.code === "notification_only_unsupported" || err.code === "one_way_tallies_unsupported")
  )
    return t("tab.link.serverUpdate");
  if (err instanceof TabApiError && err.code === "one_way_read_only")
    return t("tab.recordingMode.oneWayReadOnly");
  if (err instanceof TabApiError && err.code === "recording_upgrade_required")
    return t("tab.link.clientUpdate");
  if (err instanceof TabApiError && err.code === "shared_history_opening_required")
    return t("tab.history.openingRequired");
  if (err instanceof TabApiError && err.code === "shared_history_pending")
    return t("tab.history.pending");
  if (err instanceof TabApiError && err.code === "shared_history_changed")
    return t("tab.history.changed");
  if (err instanceof TabApiError && err.code === "credit_limit_exceeded")
    return t("credit.refusedChange");
  if (err instanceof TabApiError && err.code === "credit_confirmation_pending")
    return t("credit.pendingChange");
  if (err instanceof TabPermissionError) return t("entry.roleDenied");
  if (err instanceof TabReviewFinalError) return t("tab.reviewFinal");
  if (err instanceof TabClosedError) return t("tab.closed");
  if (err instanceof TabAuthUnavailableError) return t("tab.needsConnection");
  return t("entry.saveFailed");
}

// A long account is drawn in steps: what fits on the tallest phone first, so the page
// opens at once, then the rest while nobody waits for it.
const FIRST_ROWS = 16;
const MORE_ROWS = 40;
// One stops scrolling with a tap. That tap must not press a button that came to a
// stop under the finger.
const SCROLL_STOP_MS = 80;
const NO_PERIODS: CurrencyPeriod[] = [];

/** The key of a note's row, and of its place in the list. */
const noteKey = (id: string) => `note-${id}`;

const TOAST_GAP = 8;

type CurrencyPeriod = {
  currency: string;
  person: PersonWithBalance;
  entries: Entry[];
  settlement: { count: number; lastSettledAtMs: number | null };
  boundaries: number[];
  tab: TabLink | null;
  financialTab: TabLink | null;
  sharedSettlements: TabSettlement[];
  sharedSettlementsByTab: ReadonlyMap<string, readonly TabSettlement[]>;
  sourceLinks: TabLink[];
  before: Entry[];
  priorPeriods: Array<{ link: TabLink; entries: Entry[]; settlements: TabSettlement[] }>;
};

/** Everything a load puts on the screen, in one go. */
type CustomerPage = {
  person: PersonWithBalance;
  entries: Entry[];
  self: Self | null;
  settlement: CurrencyPeriod["settlement"];
  boundaries: number[];
  sharedSettlements: TabSettlement[];
  periods: CurrencyPeriod[];
  /** Currencies a tally can be written in, and the ones that are switched on. */
  writable: string[];
  enabled: string[];
  flows: ReadonlyMap<string, TallyFlowAmounts>;
  tab: TabLink | null;
  before: Entry[];
  refused: Entry[];
  note: PersonNoteDetails | null;
  notes: TallyNote[] | null;
  hiddenSettled: boolean;
  pendingSetup: string | null;
  details: CustomerDetails;
};

function afterCurrencySettlement(entry: Entry, period: CurrencyPeriod): boolean {
  const tab = entry.tab;
  if (tab && (tab.local_pending || tab.status === "pending" || tab.removal_state === "pending"))
    return true;
  if (
    tab?.kind === "opening" &&
    entry.amount_afn === 0 &&
    (tab.status === "accepted" || tab.status === "recorded") &&
    (tab.tab_id === period.financialTab?.tab_id || period.person.is_settled === 1) &&
    period.person.is_settled !== 0
  ) {
    const olderMarkers = [...period.sharedSettlementsByTab].some(
      ([source, markers]) => source !== tab.tab_id && markers.length > 0,
    );
    const olderRows = [
      ...period.entries,
      ...period.priorPeriods.flatMap((prior) => prior.entries),
    ].filter((row) => visibleTally(row) && row.tab?.tab_id && row.tab.tab_id !== tab.tab_id);
    const proven =
      olderMarkers &&
      olderRows.every((row) => {
        if (
          row.tab?.local_pending ||
          row.tab?.status === "pending" ||
          row.tab?.removal_state === "pending"
        )
          return false;
        if (
          row.tab?.kind === "opening" &&
          row.amount_afn === 0 &&
          (row.tab.status === "accepted" || row.tab.status === "recorded")
        )
          return true;
        return !afterSharedSettlement(row, 0, tab.tab_id, period.sharedSettlementsByTab);
      });
    // A zero handover cannot undo a real clearance, or manufacture one over
    // an unclosed source. The database also checks pre-link private records.
    if (period.person.is_settled === 1 || proven) return false;
  }
  const through = period.sharedSettlements.at(-1)?.through_seq ?? 0;
  if (entry.tab?.tab_id || period.financialTab) {
    return afterSharedSettlement(
      entry,
      through,
      period.financialTab?.tab_id ?? period.tab?.tab_id,
      period.sharedSettlementsByTab,
    );
  }
  return (
    period.settlement.lastSettledAtMs == null ||
    entryRecordedAt(entry) > period.settlement.lastSettledAtMs
  );
}

function currencyChapter(period: CurrencyPeriod): Entry[] {
  return period.entries
    .filter(visibleTally)
    .filter((entry) => afterCurrencySettlement(entry, period));
}

function timelineSettlements(period: CurrencyPeriod, searchedRows?: Entry[]) {
  const retained = new Set(
    (searchedRows ?? period.entries).flatMap((entry) =>
      entry.tab?.tab_id ? [entry.tab.tab_id] : [],
    ),
  );
  const archivedWithRows = new Set(
    period.priorPeriods
      .filter((prior) => prior.entries.some(visibleTally))
      .map((prior) => prior.link.tab_id),
  );
  return new Map(
    [...period.sharedSettlementsByTab].filter(
      ([source]) =>
        source === period.financialTab?.tab_id ||
        retained.has(source) ||
        (!searchedRows && !archivedWithRows.has(source)),
    ),
  );
}

function liveSourceLinks(period: CurrencyPeriod): TabLink[] {
  const rows = [...period.entries, ...period.priorPeriods.flatMap((prior) => prior.entries)];
  return period.sourceLinks.filter(
    (source) =>
      source.closed_at == null ||
      source.last_synced_at == null ||
      !!source.last_error ||
      rows.some(
        (entry) =>
          entry.tab?.tab_id === source.tab_id &&
          (entry.tab.local_pending ||
            entry.tab.status === "pending" ||
            entry.tab.removal_state === "pending"),
      ),
  );
}

function isCurrencyBalanceUnknown(person: PersonWithBalance): boolean {
  return person.tab_unsynced === 1 || !Number.isFinite(person.balance);
}

function summarizeCurrencyTallyFlows(period: CurrencyPeriod): TallyFlowAmounts {
  const priorSharedEntries = period.priorPeriods.flatMap(({ entries }) => entries);
  if (isCurrencyBalanceUnknown(period.person)) {
    return summarizeTallyFlows(
      [...period.entries, ...period.before, ...priorSharedEntries].filter(
        (entry) => entry.tab?.kind !== "opening",
      ),
    );
  }

  const opening = period.entries.find(
    (entry) => entry.tab?.kind === "opening" && countsTowardBalance(entry),
  );
  const openingTabId = opening?.tab?.tab_id;
  const cutover = openingTabId
    ? period.sourceLinks.find((link) => link.tab_id === openingTabId)?.linked_at
    : undefined;
  // A pending relink may have a later cutoff than the opening still in effect.
  const carriedPrivateEntries = opening
    ? period.before.filter((entry) => cutover != null && entryRecordedAt(entry) <= cutover)
    : period.before;
  return summarizeTallyFlows(period.entries, [...carriedPrivateEntries, ...priorSharedEntries]);
}

// Currency links may exist before they have a ledger. Keep those links in the
// screen's periods for invitations, writes and sync, without giving each unused
// denomination its own zero balance or an inherited settlement status.
function currencyBalanceState(person: PersonWithBalance, period?: CurrencyPeriod) {
  const entries = period?.entries ?? [];
  const chapter = period ? currencyChapter(period) : [];
  const unknown = isCurrencyBalanceUnknown(person);
  const unresolved =
    unknown ||
    person.tab_close_pending === 1 ||
    (person.tab_pending ?? 0) > 0 ||
    (person.tab_pending_count ?? 0) > 0 ||
    (person.tab_pending_balance ?? 0) !== 0 ||
    entries.some(
      (entry) =>
        entry.tab &&
        (entry.tab.local_pending ||
          (!entry.tab.voided &&
            entry.tab.kind !== "void" &&
            (entry.tab.status === "pending" || entry.tab.removal_state === "pending"))),
    );
  const settlements = period
    ? period.financialTab
      ? [...period.sharedSettlementsByTab.values()].reduce(
          (sum, markers) => sum + markers.length,
          0,
        )
      : period.settlement.count
    : 0;
  const active =
    unresolved ||
    person.balance !== 0 ||
    person.last_entry_at != null ||
    person.is_settled === 1 ||
    settlements > 0 ||
    entries.some(visibleTally);
  const settled =
    active &&
    !unresolved &&
    person.is_settled !== 0 &&
    person.balance === 0 &&
    settlements > 0 &&
    chapter.length === 0;
  return { active, settled, unknown, unresolved };
}

function canSettlePeriod(period: CurrencyPeriod): boolean {
  const chapter = currencyChapter(period);
  return (
    canWriteSharedTallies(period.financialTab) &&
    period.person.tab_unsynced !== 1 &&
    period.person.tab_close_pending !== 1 &&
    period.person.balance === 0 &&
    chapter.length > 0 &&
    (!period.financialTab ||
      chapter.some((entry) => entry.tab?.tab_id === period.financialTab?.tab_id)) &&
    // Older private boundaries could split a balanced pair by business date.
    // An explicit new marker can close that known, zero ledger atomically;
    // the command rechecks its full balance and covers all recorded rows.
    // Shared history must still prove its exact sequence chapter is zero.
    (!period.financialTab || sumAmounts(chapter.map(balanceContribution)) === 0) &&
    (period.person.tab_pending ?? 0) === 0 &&
    (period.person.tab_pending_count ?? 0) === 0 &&
    (period.person.tab_pending_balance ?? 0) === 0 &&
    !period.entries.some(
      (entry) =>
        entry.tab &&
        (entry.tab.local_pending ||
          (entry.tab.tab_id === period.financialTab?.tab_id &&
            entry.tab.removal_state === "pending") ||
          (!entry.tab.voided && entry.tab.kind !== "void" && entry.tab.status === "pending")),
    ) &&
    (!period.financialTab || period.financialTab.closed_at == null) &&
    !period.entries.some(
      (entry) =>
        entry.tab?.tab_id &&
        entry.tab.tab_id !== period.financialTab?.tab_id &&
        afterCurrencySettlement(entry, period) &&
        balanceContribution(entry) !== 0,
    )
  );
}

/** Several accepted tallies the other side is asked to delete. */
type RemovalTarget = { entry: Entry; requestId: string; rev?: number };
type RemovalConfirmation = {
  scope: string;
  epoch: number;
  identity: number;
  targets: RemovalTarget[];
};

function signedSharedAmount(amount: number): string {
  return ltrIsolate(`${amount > 0 ? "+" : amount < 0 ? "−" : ""}${formatAmount(amount)}`);
}

export default function PersonDetailScreen() {
  const primary = usePrimary();
  const { fontScale } = useWindowDimensions();
  const largeText = fontScale > 1.3;
  const router = useRouter();
  const toast = useToast();
  const pageFocused = useIsFocused();
  const [actionsHeight, setActionsHeight] = useState(100);
  const measuredActionsHeight = useRef(100);
  const keyboardMoving = useRef(false);
  const actionsHeightFrame = useRef<number | null>(null);
  const [keyboardShown, setKeyboardShown] = useState(false);
  const [searchFocused, setSearchFocused] = useState(false);
  // Android reports keyboard visibility after adjustResize has already moved
  // the dock. Prepare its compact layout on focus instead of jumping again
  // at didShow, and retain it through blur until the native keyboard hides.
  const compactDock = keyboardShown || (Platform.OS === "android" && searchFocused);
  // On iOS an explicit blur precedes willHide. Keep this control in place
  // until that event can collapse it with the native keyboard movement.
  const dismissControlVisible = searchFocused || (Platform.OS === "ios" && keyboardShown);
  const searchInputRef = useRef<TextInputInstance>(null);
  const keyboardRouteFocused = useRef(false);
  function cancelActionsHeightFrame() {
    if (actionsHeightFrame.current !== null) {
      cancelAnimationFrame(actionsHeightFrame.current);
      actionsHeightFrame.current = null;
    }
  }
  function publishActionsHeight() {
    if (keyboardRouteFocused.current) setActionsHeight(measuredActionsHeight.current);
  }
  function settleActionsHeight() {
    cancelActionsHeightFrame();
    if (Platform.OS !== "ios") {
      publishActionsHeight();
      return;
    }
    if (!keyboardRouteFocused.current) return;
    // Native keyboard padding changes the dock every frame. Publish its final
    // list reservation after those layouts, without rerendering the ledger
    // for each intermediate height.
    keyboardMoving.current = true;
    const commitFrame = requestAnimationFrame(() => {
      if (actionsHeightFrame.current !== commitFrame) return;
      const layoutFrame = requestAnimationFrame(() => {
        if (actionsHeightFrame.current !== layoutFrame) return;
        actionsHeightFrame.current = null;
        keyboardMoving.current = false;
        publishActionsHeight();
      });
      actionsHeightFrame.current = layoutFrame;
    });
    actionsHeightFrame.current = commitFrame;
  }
  useRouteFocusEffect(
    useCallback(() => {
      keyboardRouteFocused.current = true;
      keyboardMoving.current = false;
      return () => {
        keyboardRouteFocused.current = false;
        cancelActionsHeightFrame();
        keyboardMoving.current = false;
      };
    }, []),
  );
  const dismissSearchKeyboard = useCallback(() => {
    searchInputRef.current?.blur();
    setSearchFocused(false);
    Keyboard.dismiss();
  }, []);
  useEffect(() => {
    const finishHide = () => {
      // A previous hide can finish after native focus has already reopened
      // this input, before its new JS onFocus event has arrived.
      if (Platform.OS === "ios" && searchInputRef.current?.isFocused()) return;
      searchInputRef.current?.blur();
      setSearchFocused(false);
      setKeyboardShown(false);
      settleActionsHeight();
    };
    const show = Keyboard.addListener(
      Platform.OS === "ios" ? "keyboardWillShow" : "keyboardDidShow",
      () => {
        if (Platform.OS === "ios") {
          keyboardMoving.current = true;
          cancelActionsHeightFrame();
        }
        setKeyboardShown(true);
        if (Platform.OS !== "ios") settleActionsHeight();
      },
    );
    const hide = Keyboard.addListener(
      Platform.OS === "ios" ? "keyboardWillHide" : "keyboardDidHide",
      () => {
        if (Platform.OS === "ios") {
          keyboardMoving.current = true;
          cancelActionsHeightFrame();
        }
        setKeyboardShown(false);
        if (Platform.OS !== "ios") finishHide();
      },
    );
    const didShow =
      Platform.OS === "ios"
        ? Keyboard.addListener("keyboardDidShow", () => {
            setKeyboardShown(true);
            settleActionsHeight();
          })
        : null;
    // Do not blur at willHide: an interactive drag may still be cancelled.
    const didHide =
      Platform.OS === "ios" ? Keyboard.addListener("keyboardDidHide", finishHide) : null;
    return () => {
      show.remove();
      hide.remove();
      didShow?.remove();
      didHide?.remove();
      cancelActionsHeightFrame();
    };
  }, []);
  const insets = useSafeAreaInsets();
  const activeVaultId = getActiveVaultIdSyncMaybe();
  const {
    id,
    entryId: routeEntryId,
    entry: routeEntry,
    notificationKey,
    reminderId,
    reminderActionKey,
    currency: routeCurrency,
  } = useLocalSearchParams<{
    id: string;
    entryId?: string;
    /** The same as entryId, for a page that names a tally of this customer. */
    entry?: string;
    notificationKey?: string;
    reminderId?: string;
    reminderActionKey?: string;
    currency?: string;
  }>();
  const entryId = routeEntryId ?? routeEntry;
  const chosenCurrency = useCurrency();
  // The currency the page was opened with counts from its first frame.
  const appliedCurrency = useRef<string | undefined>(undefined);
  const selectedCurrency =
    typeof routeCurrency === "string" && appliedCurrency.current !== routeCurrency
      ? routeCurrency
      : chosenCurrency;
  useEffect(() => {
    appliedCurrency.current = routeCurrency;
    if (typeof routeCurrency === "string") setCurrentCurrency(routeCurrency);
  }, [routeCurrency]);
  // The kaata, account and customer. What belongs to all their currencies hangs on it.
  const customerAccount = getAccountIdSync();
  const customerScope = `${customerAccount ?? "local"}:${activeVaultId ?? "none"}:${id}`;
  const flowScope = `${customerScope}:${selectedCurrency}`;
  // The row that was tapped, and what this page showed the last time while that row
  // still says the same. Both are only for the first frame; load() reads everything.
  const [first] = useState(() => {
    const pending = activeVaultId && peekSavedEntry(id, { accountId: customerAccount, vaultId: activeVaultId });
    const row = pending ? null : firstPerson(id);
    return { row, visit: lastVisit<CustomerPage>(flowScope, row) };
  });
  const [details, setDetails] = useState<CustomerDetails | null>(first.visit?.details ?? null);
  const known = details?.scope === customerScope ? details : null;
  // The role is read again whenever the page is seen. Until that answer is there the
  // one that came with the tallies stands, so no button leaves and comes back.
  const caps = useActiveVaultWriteCaps(activeVaultId);
  const { canManageGroups, canConfigureCredit, resolved: roleResolved } = caps;
  const allowed = (action: Parameters<typeof peekVaultAction>[2], hook: boolean, read?: boolean) =>
    roleResolved || !activeVaultId
      ? hook
      : (read ?? peekVaultAction(activeVaultId, getAccountIdSync(), action) ?? hook);
  // Clerks can add; only editors and above can amend/review/cancel.
  const canCreate = allowed("entry.create", caps.canCreate, known?.access.canCreate);
  const canAmend = allowed("entry.amend", caps.canAmend, known?.access.canAmend);
  const canDelete = allowed("entry.delete", caps.canDelete, known?.access.canDelete);
  const canEditPerson = allowed("person.rename", caps.canEditPerson, known?.access.canEditPerson);
  const allowedNote = (action: "tally_note.add" | "tally_note.remove", read?: boolean) =>
    (roleResolved && activeVaultId
      ? peekVaultAction(activeVaultId, getAccountIdSync(), action)
      : null) ?? !!read;
  const canAddTallyNote = allowedNote("tally_note.add", known?.access.canAddNote);
  const canRemoveTallyNote = allowedNote("tally_note.remove", known?.access.canRemoveNote);
  const role = roleResolved ? caps.role : (known?.access.role ?? caps.role);
  const access: Pick<CustomerAccess, "role" | "canCreate" | "canAmend" | "canDelete"> = {
    role,
    canCreate,
    canAmend,
    canDelete,
  };
  const rights = rightsOf({
    access: { ...access, canEditPerson, canAddNote: canAddTallyNote, canRemoveNote: canRemoveTallyNote },
    books: known?.books ?? false,
  });
  const canManageCredit = roleResolved && canConfigureCredit;
  const nativeTallyScroll = useMemo(
    () => Gesture.Native().shouldActivateOnStart(false).disallowInterruption(false),
    [],
  );
  const filterIntent = JSON.stringify([flowScope, entryId, notificationKey]);
  const filterOwnership = useRef({ scope: filterIntent, epoch: 0 });
  if (filterOwnership.current.scope !== filterIntent)
    filterOwnership.current = { scope: filterIntent, epoch: filterOwnership.current.epoch + 1 };
  const filterEpoch = filterOwnership.current.epoch;
  const [tallyView, setTallyView] = useState({
    scope: flowScope,
    filter: DEFAULT_TALLY_LIST_FILTER,
  });
  const scrollRef = useRef<ScrollViewInstance>(null);
  const tallyContentY = useRef(0);
  const entriesCardY = useRef(new Map<string, number>());
  const entryPositions = useRef(new Map<string, { y: number; height: number; card: string }>());
  const layoutScope = useRef(flowScope);
  const layoutKey = `${filterIntent}:${filterEpoch}`;
  const layoutPresentation = useRef(layoutKey);
  if (layoutScope.current !== flowScope || layoutPresentation.current !== layoutKey) {
    layoutScope.current = flowScope;
    layoutPresentation.current = layoutKey;
    tallyContentY.current = 0;
    entriesCardY.current.clear();
    entryPositions.current.clear();
  }
  const viewport = useRef({ offset: 0, height: 0 });
  const lastScroll = useRef(0);
  const isScrolling = useCallback(() => Date.now() - lastScroll.current < SCROLL_STOP_MS, []);
  const highlightedRequest = useRef("");
  const draggedAfterSave = useRef<string | null>(null);
  const [highlight, setHighlight] = useState<{ id: string; key: string } | null>(null);
  const [reviewHighlights, setReviewHighlights] = useState<
    Map<string, { key: string; status: "accepted" | "disputed" }>
  >(new Map());
  const reviewSnapshot = useRef<ReviewSnapshot | null>(null);
  const reviewEpoch = useRef(0);
  const reviewSequence = useRef(0);
  const visibleReviewIds = useRef(new Set<string>());
  const toastRef = useRef(toast);
  toastRef.current = toast;
  useEffect(() => {
    if (reviewHighlights.size === 0) return;
    const timer = setTimeout(() => setReviewHighlights(new Map()), 1800);
    return () => clearTimeout(timer);
  }, [reviewHighlights]);
  // Subscribes to locale changes — flipping language in Settings re-renders
  // this screen and all its descendants, so strings via t() refresh too.
  const isRTL = useIsRTL();
  const locale = getLocale();
  const entryActionLabels = getEntryActionLabels(useEntryActionPreset());
  // Repaints the settled-chapter lines when the calendar OR the language
  // changes — the latter matters even at a fixed calendar, because language
  // picks the script ("5 Aug 2026" vs "۵ اگست ۲۰۲۶").
  const calendar = useCalendar();

  const [person, setPerson] = useState<PersonWithBalance | null>(
    first.visit?.person ?? first.row,
  );
  const [customerNote, setCustomerNote] = useState<{
    scope: string;
    value: PersonNoteDetails | null;
  }>({
    scope: first.visit ? flowScope : "",
    value: first.visit?.note ?? null,
  });
  const visibleCustomerNote = customerNote.scope === flowScope ? customerNote.value : null;
  const customerNoteKey = JSON.stringify([
    flowScope,
    visibleCustomerNote?.note,
    visibleCustomerNote?.updated?.eventId,
  ]);
  const [entries, setEntries] = useState<Entry[]>(first.visit?.entries ?? []);
  const [self, setSelf] = useState<Self | null>(first.visit?.self ?? null);
  const [loaded, setLoaded] = useState(false);
  const [loadFailed, setLoadFailed] = useState(false);
  const [readingSave, setReadingSave] = useState(false);
  const waiting = pageFocused && readingSave;
  const amountsPending = useSlow(waiting, 150);
  const readState = useRef<"failed" | "reading" | "ready">("ready");
  readState.current = loadFailed && !person ? "failed" : readingSave ? "reading" : "ready";
  const [sheetFor, setSheetFor] = useState<Entry | null>(null);
  const [checkScope, setCheckScope] = useState<string | null>(null);
  const closeComparison = useCallback(() => setCheckScope(null), []);
  const [signingIn, setSigningIn] = useState(false);
  // A tally that stands open: the one that was just saved, or one that a button leads
  // to. `show` scrolls to it and lights it up for a moment.
  const cardCurrency = useRef<string | null>(null);
  const [savedCard, setSavedCard] = useState<{ scope: string; id: string; currency: string } | null>(null);
  const [opened, setOpened] = useState<{
    scope: string;
    id: string;
    key: string;
    show: boolean;
  } | null>(null);
  // Decided once, so the line is there from the first frame or not at all.
  const [hinted] = useState(wantsTallyHint);
  // Settle-up ("rule off the account", 2026-07-27). No persistent buttons:
  // the affordance is a ruled-line row that only exists at balance zero with
  // an open chapter. Earlier tallies stay behind the full-history toggle.
  const [settlement, setSettlement] = useState<{ count: number; lastSettledAtMs: number | null }>(
    first.visit?.settlement ?? { count: 0, lastSettledAtMs: null },
  );
  // Every boundary (oldest→newest) — the full-history view draws each
  // ruled-off line with its settlement date, like a paper khata.
  const [boundaries, setBoundaries] = useState<number[]>(first.visit?.boundaries ?? []);
  const [sharedSettlements, setSharedSettlements] = useState<TabSettlement[]>(
    first.visit?.sharedSettlements ?? [],
  );
  const [currencyPeriods, setCurrencyPeriods] = useState<CurrencyPeriod[]>(
    first.visit?.periods ?? [],
  );
  const [entryCurrencies, setEntryCurrencies] = useState<{
    scope: string;
    codes: string[];
    enabled: string[];
  }>({
    scope: first.visit ? flowScope : "",
    codes: first.visit?.writable ?? [],
    enabled: first.visit?.enabled ?? [],
  });
  const writableEntryCurrency =
    entryCurrencies.scope === flowScope
      ? (entryCurrencies.codes.find((code) => code === (person?.currency ?? selectedCurrency)) ??
        entryCurrencies.codes[0])
      : undefined;
  const [settleCurrency, setSettleCurrency] = useState<string | null>(null);
  const settlementRequest = useRef<{ id: string; throughSeq: number; tabId: string } | null>(null);
  const [historyDisclosure, setHistoryDisclosure] = useState({ key: "", expanded: false });
  const showFullHistory = historyDisclosure.key === layoutKey && historyDisclosure.expanded;
  const [searchQuery, setSearchQuery] = useState("");
  const [dateRange, setDateRange] = useState<TallyDateRange | null>(null);
  const [dateSheetVisible, setDateSheetVisible] = useState(false);
  const screenScope = useRef(flowScope);
  screenScope.current = flowScope;
  const [selectionScope, setSelectionScope] = useState<string | null>(null);
  const [selectionMeasurement, setSelectionMeasurement] = useState<{
    scope: string | null;
    height: number;
  }>({ scope: null, height: 0 });
  const selectionMeasurementRef = useRef(selectionMeasurement);
  const [selectedEntryIds, setSelectedEntryIds] = useState<Set<string>>(new Set());
  const selectionConfirmationVersion = useRef(0);
  const [selectionBusy, setSelectionBusy] = useState(false);
  const selectionBusyRef = useRef(false);
  const [removalConfirmation, setRemovalConfirmation] = useState<RemovalConfirmation | null>(null);
  const removalConfirmationRef = useRef<RemovalConfirmation | null>(null);
  const removalRequests = useRef(new Map<string, string>());
  const removalIdentity = useRef(0);
  const sharedAuthority = useRef({ amend: false, remove: false });
  sharedAuthority.current = {
    amend: roleResolved && canAmend,
    remove: roleResolved && canDelete,
  };
  useEffect(
    () =>
      onAccountIdentityChanged(() => {
        removalIdentity.current++;
      }),
    [],
  );
  useEffect(() => {
    setSearchQuery("");
    setDateRange(null);
    setTallyView({ scope: flowScope, filter: DEFAULT_TALLY_LIST_FILTER });
    setDateSheetVisible(false);
    setSheetFor(null);
    setCheckScope(null);
    setSigningIn(false);
    setOpened(null);
    setManagementCurrency(null);
    setUnlinkRequest(null);
    setLinkedSheetVisible(false);
    setInviteVisible(false);
    dismissSearchKeyboard();
  }, [flowScope, entryId, notificationKey, dismissSearchKeyboard]);
  useEffect(() => {
    // A notification may target an old chapter. Prepare its full timeline once;
    // ordinary filters and re-renders must not reopen a manually closed history.
    setHistoryDisclosure({ key: layoutKey, expanded: !!entryId });
  }, [layoutKey]);
  // One tally to scroll to: the one a button of this page leads to, or the one of a
  // notification. A tally that was just saved is only brought into view.
  const target = opened?.scope === flowScope ? opened : null;
  const targetId = target?.id ?? entryId;
  const targetKey = target?.key ?? [id, entryId, notificationKey].join(":");
  /** Where a row stands on the page, or null while it was not laid out. */
  const placeOf = (key: string) => {
    const row = entryPositions.current.get(key);
    const cardY = row && entriesCardY.current.get(row.card);
    if (!row || cardY == null || !viewport.current.height) return null;
    return {
      top: tallyContentY.current + cardY + row.y,
      height: row.height,
      offset: viewport.current.offset,
      viewport: viewport.current.height,
      bottomInset: actionsHeight,
    };
  };
  const revealTally = useCallback(() => {
    if (
      !pageFocused ||
      readingSave ||
      !targetId ||
      highlightedRequest.current === targetKey ||
      (target?.show === false && draggedAfterSave.current === targetId) ||
      (!target && !showFullHistory) ||
      !entries.some((e) => e.id === targetId)
    )
      return;
    const place = placeOf(targetId);
    if (!place || entryPositions.current.get(targetId)?.card !== `${flowScope}:current`) return;
    highlightedRequest.current = targetKey;
    const y = tallyScrollTarget(place);
    if (y != null)
      scrollRef.current?.scrollTo({ y, animated: (!target || target.show) && !getReducedMotion() });
    if (!target || target.show) setHighlight({ id: targetId, key: targetKey });
  }, [pageFocused, readingSave, target, targetId, targetKey, flowScope, showFullHistory, entries, actionsHeight]);
  useEffect(() => {
    // Wait for history layout; onLayout/content-size handle cold loads.
    const frame = requestAnimationFrame(revealTally);
    return () => cancelAnimationFrame(frame);
  }, [revealTally, entries]);
  // A tap opened this row. When it has its new height, its last line, the one with
  // Edit and Delete, is brought above the money buttons.
  const openedByTap = useRef<string | null>(null);
  const rowOpened = useCallback((key: string) => {
    openedByTap.current = key;
  }, []);
  const tallyOpened = useCallback((entry: Entry) => rowOpened(entry.id), [rowOpened]);
  const noteOpened = useCallback((note: TallyNote) => rowOpened(noteKey(note.id)), [rowOpened]);
  const showOpened = (key: string) => {
    if (openedByTap.current !== key) return;
    openedByTap.current = null;
    const place = placeOf(key);
    const y = place && openedScrollTarget(place);
    if (y != null) scrollRef.current?.scrollTo({ y, animated: !getReducedMotion() });
  };
  const [confirmSettle, setConfirmSettle] = useState(false);
  const settlingRef = useRef(false);
  const [settling, setSettling] = useState(false);
  const settledPromptAt = useRef(0);
  const [settledListPrompt, setSettledListPrompt] = useState<string | null>(null);
  const [settledListPreference, setSettledListPreference] = useState<{ scope: string; hidden: boolean } | null>(
    first.visit ? { scope: flowScope, hidden: first.visit.hiddenSettled } : null,
  );
  const settledListSaving = useRef(false);
  const showSettledListPrompt = settledListPrompt === flowScope;
  useFocusEffect(useCallback(() => () => setSettledListPrompt(null), []));
  // Hold a single share from language selection through review and upload.
  const [pingEditor, setPingEditor] = useState<ComponentProps<typeof WhatsAppMessageEditor> | null>(
    null,
  );
  const pingSource = useRef({ person, self, currencyPeriods });
  pingSource.current = { person, self, currencyPeriods };
  const [pingStage, setPingStage] = useState<WhatsAppShareStage | null>(null);
  const pinging = pingStage != null;
  // Offer a ping after a new tally or an in-app reminder View. Native taps
  // start the flow directly, so don't flash the manual nudge during loading.
  const [pingNudge, setPingNudge] = useState(false);
  const [dueCandidate, setDueCandidate] = useState<{
    scope: string;
    entryId: string;
    link: TabLink;
    expires: number;
  } | null>(null);
  const [offeredEntry, setOfferedEntry] = useState<string | null>(null);
  useEffect(() => {
    if (reminderActionKey) setPingNudge(false);
    else if (reminderId) setPingNudge(true);
  }, [reminderId, reminderActionKey]);
  const pingBusyRef = useRef(false);
  const pingAbortRef = useRef<AbortController | null>(null);
  // Message-language picker for the ping, shown when bill language is 'ask'.
  const [askLangVisible, setAskLangVisible] = useState(false);
  const pingLanguageChosen = useRef(false);
  // The language sheet needs a moment to leave. The message is prepared meanwhile and
  // only its editor waits for that.
  const pingSheetGoneAt = useRef(0);
  const cancelPing = useCallback(() => {
    pingLanguageChosen.current = true;
    setAskLangVisible(false);
    pingAbortRef.current?.abort();
    setPingEditor(null);
    pingAbortRef.current = null;
    pingBusyRef.current = false;
    setPingStage(null);
  }, []);
  useEffect(() => () => cancelPing(), [cancelPing, flowScope]);
  // Statement export. It used to live on the EDIT screen, behind the pencil —
  // which hid it twice over. Nobody looks for "give me a copy of this account"
  // inside a form for changing someone's name, and the pencil only renders
  // when canAmend, so a clerk or viewer could never export a statement they
  // were perfectly entitled to read. Exporting is a READ; it belongs here,
  // next to the ledger it describes, ungated by write permission.
  const [exportSheetVisible, setExportSheetVisible] = useState(false);
  const [sendSheet, setSendSheet] = useState<"choose" | "link" | null>(null);
  const [linkRelation, setLinkRelation] = useState<string | null>(null);
  const [exporting, setExporting] = useState(false);
  const exportingRef = useRef(false);

  // MUTUAL TAB (docs/mutual-tab-design.md §4.4). `tabHistory` is the contact's
  // tab whether it is live or closed; `link` is the same row only while it is
  // OPEN for new sharing. Existing pending tallies can still be reviewed after
  // unlinking; they resolve against their own retained tab, never a newer link.
  // Once shared, `entries` are the tab's rows and `person.balance` is the tab
  // balance (D8); `preLink` holds the frozen local rows from before linking,
  // shown behind a fold and excluded from the balance because the opening
  // entry already carries their sum. Closing does not undo any of that: the
  // rows and the fold stay, so the history and the number both survive.
  const [tabHistory, setTabHistory] = useState<TabLink | null>(first.visit?.tab ?? null);
  const link = tabHistory != null && tabHistory.closed_at == null ? tabHistory : null;
  // An untouched invitation has no ledger chapter of its own. Keep its
  // management link above, but retain the private or earlier shared book.
  const financialTabHistory =
    (currencyPeriods.find((period) => period.currency === selectedCurrency) ?? currencyPeriods[0])
      ?.financialTab ?? null;
  const invitationNow = useInvitationTime(
    currencyPeriods
      .filter(
        ({ tab }) =>
          tab &&
          tab.closed_at == null &&
          tab.other_joined_at == null &&
          tab.invitation_declined_at == null,
      )
      .map(({ tab }) => tab?.invitation_expires_at),
  );
  const [preLink, setPreLink] = useState<Entry[]>(first.visit?.before ?? []);
  const [preLinkOpen, setPreLinkOpen] = useState(false);
  const [refusedTallies, setRefusedTallies] = useState<Entry[]>(first.visit?.refused ?? []);
  const [failedTalliesOpen, setFailedTalliesOpen] = useState(false);
  const [flowHistory, setFlowHistory] = useState<{
    scope: string;
    summaries: ReadonlyMap<string, TallyFlowAmounts>;
  } | null>(first.visit ? { scope: flowScope, summaries: first.visit.flows } : null);
  // Everything below belongs to this customer in this currency. Before that only the
  // row of Home is known: the name, the phone number and the balance.
  const ready = flowHistory?.scope === flowScope;
  const sharedAccountStatus = ready
    ? combinedSharedAccountStatus(
        currencyPeriods.map((period) => sharedAccountLinkStatus(period.tab, invitationNow)),
      )
    : person
      ? personSharedAccountStatus(person, invitationNow)
      : "none";
  // Edits and deletions on this page wait for the rows to commit together.
  // A separate entry form can leave while its customer read is still running.
  const [commit, setCommit] = useState(0);
  const waitingForPage = useRef(new Map<number, () => void>());
  const nextCommit = useRef(0);
  useEffect(() => {
    for (const [ticket, done] of waitingForPage.current) {
      if (ticket > commit) continue;
      waitingForPage.current.delete(ticket);
      done();
    }
  }, [commit]);
  const loadGeneration = useRef(0),
    loadMounted = useRef(true);
  useEffect(() => {
    loadMounted.current = true;
    return () => {
      loadMounted.current = false;
      loadGeneration.current++;
      for (const done of waitingForPage.current.values()) done();
      waitingForPage.current.clear();
    };
  }, []);
  // The menu opens ONE invitation dialog: explanation, creation, and (only
  // without a saved number) delivery choices all stay on the same surface.
  const [inviteVisible, setInviteVisible] = useState(false);
  const [linkedSheetVisible, setLinkedSheetVisible] = useState(false);
  const [managementCurrency, setManagementCurrency] = useState<string | null>(null);
  const openGroupLink = currencyPeriods
    .map((period) => period.tab)
    .find((candidate) => candidate?.group_id && candidate.closed_at == null);
  const legacyLinkedPeriods = currencyPeriods.filter(
    (period) => period.tab && !period.tab.group_id && period.tab.closed_at == null,
  );
  const managementLink =
    managementCurrency == null
      ? (openGroupLink ?? link)
      : (currencyPeriods.find((period) => period.currency === managementCurrency)?.tab ?? null);
  // Several accounts from the time before they were joined into one: which of them?
  const choosingLink =
    managementCurrency == null && !openGroupLink && legacyLinkedPeriods.length > 1;
  function linkedCurrencies(target: TabLink) {
    return target.group_id
      ? currencyPeriods.filter((p) => p.tab?.group_id === target.group_id).map((p) => p.currency)
      : [target.currency];
  }
  const managementCurrencies = managementLink
    ? linkedCurrencies(managementLink)
    : [managementCurrency ?? person?.currency ?? selectedCurrency];
  const managementCurrencyLabel = managementCurrencies.map(getCurrencyLabel).join(" · ");
  const pendingInvite = [openGroupLink, link, ...legacyLinkedPeriods.map((p) => p.tab)].find(
    canCancelInvitation,
  );
  const [unfinishedSetup, setUnfinishedSetup] = useState<{
    scope: string;
    requestId: string;
  } | null>(
    first.visit?.pendingSetup ? { scope: flowScope, requestId: first.visit.pendingSetup } : null,
  );
  const unfinishedInvite =
    !pendingInvite && unfinishedSetup?.scope === flowScope ? unfinishedSetup : null;
  const inviteStatus = unfinishedInvite
    ? "unfinished"
    : pendingInvite
      ? sharedAccountLinkStatus(pendingInvite, invitationNow)
      : sharedAccountStatus;
  const showInvitationStatus =
    inviteStatus === "waiting" ||
    inviteStatus === "declined" ||
    inviteStatus === "expired" ||
    inviteStatus === "unfinished";
  // A join or a replacement invitation can arrive while confirmation is open.
  // Bind both the action and the exact target to what the user tapped.
  const [unlinkRequest, setUnlinkRequest] = useState<{
    open: boolean;
    target: TabLink | null;
    pendingId?: string;
    invitation: boolean;
    currencies: string;
    scope: string;
  } | null>(null);
  const confirmUnlink = unlinkRequest?.scope === flowScope && unlinkRequest.open;
  const dismissUnlink = () => setUnlinkRequest((request) => request && { ...request, open: false });
  const unlinking = useRef(false);
  const [cancellingInvite, setCancellingInvite] = useState(false);

  async function onExport(
    format: ExportFormat,
    destination: ExportDestination,
    options: ExportOptions,
  ) {
    if (!id || exportingRef.current) return;
    exportingRef.current = true;
    setExporting(true);
    try {
      const outcome = await exportPersonStatement(id, format, destination, options);
      // Non-null only on a completed save to the phone — a share needs no
      // confirmation and a cancelled destination picker stays silent.
      const msg = savedMessage(t, bidiIsolate, outcome);
      if (msg) toast.push(msg, "success");
    } catch (err) {
      console.warn("[person] export failed", err);
      toast.push(exportFailureMessage(err, t("personEdit.exportFailed")), "error");
    } finally {
      exportingRef.current = false;
      setExporting(false);
    }
  }
  const mediaEntries = useMemo(() => [...entries, ...preLink], [entries, preLink]);
  const photoCount = useTallyPhotos(ready ? activeVaultId : null, mediaEntries);
  const routeIsCurrent = useCallback(
    () =>
      loadMounted.current &&
      keyboardRouteFocused.current &&
      readState.current !== "failed" &&
      screenScope.current === flowScope &&
      `${getAccountIdSync() ?? "local"}:${getActiveVaultIdSyncMaybe() ?? "none"}:${id}:${getCurrentCurrencyCode()}` ===
        flowScope,
    [flowScope, id],
  );
  const screenIsCurrent = useCallback(
    () => readState.current === "ready" && routeIsCurrent(),
    [routeIsCurrent],
  );
  const tallyNotes = useTallyNotes({
    vaultId: activeVaultId,
    personId: id,
    canAdd: canAddTallyNote,
    canRemove: canRemoveTallyNote,
    scopeKey: customerScope,
    initial: first.visit?.notes,
    isCurrent: screenIsCurrent,
  });
  const showNoteAction = canAddTallyNote && !(canCreate && writableEntryCurrency);
  // Every role sees which groups a customer is in; only managers edit them.
  const customerGroups = useCustomerGroups(activeVaultId);
  const personGroupNames = (customerGroups.groupsByPerson[id] ?? [])
    .map((groupId) => customerGroups.groups.find((group) => group.id === groupId)?.name)
    .filter((name): name is string => !!name);
  const membersCount = useMembersCount(activeVaultId);
  const isShared = membersCount > 1;
  // Private chapter membership follows immutable recording time. An editable
  // business date changes the row's date, never which settlement closed it.
  // The settled section changes visibility, never stored money.
  //
  // Shared chapters use server sequence, so backdating a new tally can never
  // tuck it behind an old settlement. Local boundaries only apply locally.
  const displayedEntries = useMemo(() => entries.filter(visibleTally), [entries]);
  const flowSummaries = ready ? flowHistory.summaries : undefined;
  const notSent = known?.notSent ?? null;
  // Without the ones that were deleted from this list.
  const failedTallies = useMemo(
    () => (notSent ? refusedTallies.filter(({ id }) => notSent.has(id)) : refusedTallies),
    [refusedTallies, notSent],
  );
  const writableLink =
    currencyPeriods.find((period) => period.currency === writableEntryCurrency)?.tab ?? null;
  const openLink = writableLink?.closed_at == null ? (writableLink ?? openGroupLink ?? null) : null;
  // A phone that lost its sign-in can't write in a shared account.
  const signedOut = useSignedOut(true, openLink, "entry.create") && !!openLink;
  const { places, stand, deletable } = useTallyPlaces({
    name: person?.name ?? "",
    entries: displayedEntries,
    before: preLink,
    failed: failedTallies,
    periods: ready ? currencyPeriods : NO_PERIODS,
    details: known,
    access,
    rights,
    enabled: entryCurrencies.scope === flowScope ? entryCurrencies.enabled : null,
    signedOut,
    currency: person?.currency ?? selectedCurrency,
    photoCount,
  });
  // What the actions below read at the moment of a press.
  const onScreen = useRef({
    keys: [] as string[],
    failedKeys: [] as string[],
    left: new Map<string, number>() as ReadonlyMap<string, number>,
  });
  const tallyActions = useTallyActions({
    scope: customerScope,
    vaultId: activeVaultId,
    personId: id,
    person,
    owner: known?.owner ?? null,
    rights,
    isCurrent: screenIsCurrent,
    find: (entry) => places.get(entry) ?? null,
    offers: (entry, button) => stands(entry, button),
    linkFor,
    above: (entry) => {
      const { keys, failedKeys } = onScreen.current;
      return keysAbove(failedKeys.includes(entry) ? failedKeys : keys, entry);
    },
    left: (entry) => onScreen.current.left.get(entry),
    load: () => loadLatest(),
    reveal: showTally,
    onSignIn: () => setSigningIn(true),
  });
  // A tally that is in the list again is not gone, whatever happened before.
  const goneTallies = useMemo(
    () => [...tallyActions.gone.values()].filter(({ entry }) => !places.has(entry.id)),
    [tallyActions.gone, places],
  );
  const goneById = useMemo(
    () => new Map(goneTallies.map((gone) => [gone.entry.id, gone])),
    [goneTallies],
  );
  const tallyCurrencyCodes = useMemo(
    () =>
      normalizeTallyCurrencies([
        ...(person ? personCurrencyRows(person) : []).map(
          (row) => row.currency ?? selectedCurrency,
        ),
        ...[...entries, ...preLink, ...failedTallies].map(
          (entry) => entry.currency ?? selectedCurrency,
        ),
      ]),
    [person, entries, preLink, failedTallies, selectedCurrency],
  );
  const tallyFilter = normalizeTallyListFilter(
    tallyView.scope === flowScope ? tallyView.filter : DEFAULT_TALLY_LIST_FILTER,
    tallyCurrencyCodes,
  );
  const tallyFilterKey = JSON.stringify(tallyFilter);
  const tallyFilterRef = useRef(tallyFilter);
  tallyFilterRef.current = tallyFilter;
  const searchTerms = useMemo(() => noteSearchTerms(searchQuery), [searchQuery]);
  const directionalFiltering = tallyFilter.direction !== "all" || tallyFilter.currencies.length > 0;
  const tallyFiltersApplied = directionalFiltering || dateRange != null;
  const tallyFiltersActive = tallyFiltersApplied || tallyFilter.sort !== "recent";
  const searching = searchTerms.length > 0 || dateRange != null || directionalFiltering;
  const searchingRef = useRef(searching);
  const searchedAfterSave = useRef<string | null>(null);
  searchingRef.current = searching;
  const matchedEntries = useMemo(
    () =>
      filterTallyEntries(
        filterTalliesByDate(filterTallies(displayedEntries, searchTerms), dateRange),
        tallyFilter,
        selectedCurrency,
      ),
    [displayedEntries, searchTerms, dateRange, tallyFilterKey, selectedCurrency],
  );
  const matchedPreLink = useMemo(() => {
    const matched = filterTallyEntries(
      filterTalliesByDate(filterTallies(preLink, searchTerms), dateRange),
      tallyFilter,
      selectedCurrency,
    );
    return tallyFilter.sort === "recent"
      ? matched
      : sortTallyEntries(matched, tallyFilter.sort, selectedCurrency);
  }, [preLink, searchTerms, dateRange, tallyFilterKey, selectedCurrency]);
  // Just deleted ones stay in their place, but only where the search would show them.
  const matchedGone = useMemo(() => {
    const matched = new Set(
      filterTallyEntries(
        filterTalliesByDate(
          filterTallies(
            goneTallies.map(({ entry }) => entry),
            searchTerms,
          ),
          dateRange,
        ),
        tallyFilter,
        selectedCurrency,
      ).map(({ id }) => id),
    );
    return goneTallies.filter(({ entry }) => matched.has(entry.id));
  }, [goneTallies, searchTerms, dateRange, tallyFilterKey, selectedCurrency]);
  const matchedFailedTallies = useMemo(() => {
    const matched = filterTallyEntries(
      filterTalliesByDate(filterTallies(failedTallies, searchTerms), dateRange),
      tallyFilter,
      selectedCurrency,
    );
    const sorted =
      tallyFilter.sort === "recent"
        ? matched
        : sortTallyEntries(matched, tallyFilter.sort, selectedCurrency);
    return keepPlaces(
      sorted,
      matchedGone.flatMap(({ entry, above, notSent }) =>
        notSent ? [{ item: entry, above }] : [],
      ),
      { keyOf: (entry) => entry.id, timeOf: (entry) => entry.created_at },
    );
  }, [failedTallies, matchedGone, searchTerms, dateRange, tallyFilterKey, selectedCurrency]);
  const matchedNotes = useMemo(() => {
    if (directionalFiltering) return [];
    const notes = tallyNotes.notes.map((note) => ({
      value: note,
      note: note.number == null ? note.note : `${note.note} ${note.number}`,
      created_at: note.createdAt,
    }));
    return filterTalliesByDate(filterTalliesByNote(notes, searchTerms), dateRange).map(
      ({ value }) => value,
    );
  }, [tallyNotes.notes, directionalFiltering, searchTerms, dateRange]);
  const hasHistory =
    entries.length > 0 ||
    preLink.length > 0 ||
    failedTallies.length > 0 ||
    goneTallies.length > 0 ||
    tallyNotes.notes.length > 0;
  const dateRangeLabel = formatDateRangeLabel(dateRange, locale, calendar);
  const searchResultCount =
    matchedEntries.length +
    matchedPreLink.length +
    matchedFailedTallies.length +
    matchedNotes.length;
  const chapterEntries = useMemo(
    () =>
      displayedEntries.filter((entry) => {
        const period = currencyPeriods.find(
          (period) => period.currency === (entry.currency ?? person?.currency ?? selectedCurrency),
        );
        if (!period) return true;
        return afterCurrencySettlement(entry, period);
      }),
    [displayedEntries, currencyPeriods, person?.currency, selectedCurrency],
  );
  // The current chapter must explain the complete balance in every currency.
  // Retroactive edits, backdated amounts and unknown/pending shared changes
  // keep the full history visible rather than hiding records behind a boundary.
  const chapterCoherent = currencyPeriods.every(
    (period) =>
      period.person.tab_unsynced !== 1 &&
      period.person.tab_close_pending !== 1 &&
      (period.person.tab_pending ?? 0) === 0 &&
      (period.person.tab_pending_count ?? 0) === 0 &&
      (period.person.tab_pending_balance ?? 0) === 0 &&
      !period.entries.some(
        (entry) =>
          entry.tab &&
          (entry.tab.local_pending ||
            (!entry.tab.voided &&
              entry.tab.kind !== "void" &&
              (entry.tab.status === "pending" || entry.tab.removal_state === "pending"))),
      ) &&
      sumAmounts(currencyChapter(period).map(balanceContribution)) === period.person.balance,
  );
  const settledTallyCount = displayedEntries.length - chapterEntries.length;
  const hasSettledReceipts = currencyPeriods.some((period) =>
    [...timelineSettlements(period).values()].some((markers) => markers.length > 0),
  );
  const effectiveShowFull = showFullHistory || !chapterCoherent;
  const visibleEntries = effectiveShowFull ? displayedEntries : chapterEntries;
  // Full history keeps each row in its recorded chapter and uses business
  // dates only to order rows within that chapter. Adjacent empty settlement
  // markers collapse; a later backdated row cannot move beneath an old line.
  type FinancialHistoryItem =
    | { kind: "entry"; entry: Entry }
    | { kind: "marker"; ms: number; settlement?: TabSettlement; currency?: string };
  type HistoryItem = FinancialHistoryItem | { kind: "note"; note: TallyNote };
  const historyStamp = (item: FinancialHistoryItem) =>
    item.kind === "marker" ? item.ms : item.entry.created_at;
  const historyKey = (item: HistoryItem) =>
    item.kind === "entry"
      ? item.entry.id
      : item.kind === "note"
        ? noteKey(tallyNotes.rowKey(item.note.id))
        : `m-${item.ms}-${item.currency ?? ""}`;
  const withLocalMarkers = useCallback(
    (list: Entry[], localBoundaries = boundaries): FinancialHistoryItem[] => {
      const items: FinancialHistoryItem[] = [];
      const desc = [...new Set(localBoundaries)].sort((a, b) => b - a);
      const chapter = (recordedAt: number) => {
        let first = 0;
        let end = desc.length;
        while (first < end) {
          const middle = (first + end) >>> 1;
          if (desc[middle] >= recordedAt) first = middle + 1;
          else end = middle;
        }
        return first;
      };
      const ordered = list
        .map((entry) => ({ entry, chapter: chapter(entryRecordedAt(entry)) }))
        .sort(
          (a, b) =>
            a.chapter - b.chapter ||
            b.entry.created_at - a.entry.created_at ||
            b.entry.id.localeCompare(a.entry.id),
        );
      let bi = 0;
      for (const { entry: e } of ordered) {
        while (bi < desc.length && desc[bi] >= entryRecordedAt(e)) {
          if (items.length === 0 || items[items.length - 1].kind !== "marker") {
            items.push({ kind: "marker", ms: desc[bi] });
          }
          bi++;
        }
        items.push({ kind: "entry", entry: e });
      }
      return items;
    },
    [boundaries],
  );
  // Under each tally, what was left after it. The whole account counts here, in
  // the order of the full history, whatever the list shows at the moment.
  const leftAfter = useMemo(() => {
    const all = new Map<string, number>();
    for (const period of currencyPeriods) {
      if (period.person.tab_unsynced === 1) continue;
      const rows = period.entries.filter(visibleTally);
      const items = period.financialTab
        ? sharedHistory(
            rows,
            period.sharedSettlements,
            period.financialTab.tab_id,
            timelineSettlements(period),
          )
        : withLocalMarkers(rows, period.boundaries);
      for (const [entry, left] of leftAfterEach(
        items.flatMap((item) => (item.kind === "entry" ? [item.entry] : [])),
        toMinorUnits(period.person.balance),
        (row) => (countsTowardBalance(row) ? toMinorUnits(recordedAmount(row)) : null),
      ))
        all.set(entry, left);
    }
    return all;
  }, [currencyPeriods, withLocalMarkers]);
  // Expanding history uses this same timeline. Search and view filters always
  // span settled chapters without changing balances or stored records.
  const allHistoryItems = useMemo<FinancialHistoryItem[]>(() => {
    if (currencyPeriods.length > 1) {
      const list = searching ? matchedEntries : visibleEntries;
      const streams: FinancialHistoryItem[][] = currencyPeriods.map((period) => {
        const rows = list.filter(
          (entry) => (entry.currency ?? person?.currency ?? selectedCurrency) === period.currency,
        );
        if (period.financialTab)
          return sharedHistory(
            rows,
            searching || effectiveShowFull ? period.sharedSettlements : [],
            period.financialTab.tab_id,
            searching || effectiveShowFull
              ? timelineSettlements(period, searching ? rows : undefined)
              : undefined,
          ).map((item) => (item.kind === "marker" ? { ...item, currency: period.currency } : item));
        if (!(searching || effectiveShowFull))
          return rows.map((entry) => ({ kind: "entry" as const, entry }));
        return withLocalMarkers(rows, period.boundaries).map((item) =>
          item.kind === "marker" ? { ...item, currency: period.currency } : item,
        );
      });
      // Merge the currency timelines without reordering either one's chapter
      // markers (or a shared period's authoritative server sequences).
      const positions = streams.map(() => 0);
      const merged: FinancialHistoryItem[] = [];
      for (;;) {
        let next = -1;
        for (let i = 0; i < streams.length; i++) {
          const head = streams[i][positions[i]];
          if (
            head &&
            (next < 0 || historyStamp(head) > historyStamp(streams[next][positions[next]]))
          )
            next = i;
        }
        if (next < 0) break;
        merged.push(streams[next][positions[next]++]);
      }
      return merged;
    }
    if (searching) {
      const items = financialTabHistory
        ? sharedHistory(
            matchedEntries,
            sharedSettlements,
            financialTabHistory.tab_id,
            (() => {
              const period = currencyPeriods.find(
                (period) => period.financialTab?.tab_id === financialTabHistory.tab_id,
              );
              return period ? timelineSettlements(period, matchedEntries) : undefined;
            })(),
          )
        : withLocalMarkers(matchedEntries);
      const shown = items.filter(
        (item, i) => item.kind === "entry" || items[i - 1]?.kind !== "marker",
      );
      while (shown.at(-1)?.kind === "marker") shown.pop();
      return shown;
    }
    if (financialTabHistory)
      return sharedHistory(
        visibleEntries,
        effectiveShowFull ? sharedSettlements : [],
        financialTabHistory.tab_id,
        effectiveShowFull
          ? (() => {
              const period = currencyPeriods.find(
                (period) => period.financialTab?.tab_id === financialTabHistory.tab_id,
              );
              return period ? timelineSettlements(period) : undefined;
            })()
          : undefined,
      );
    if (!effectiveShowFull || boundaries.length === 0)
      return visibleEntries.map((entry) => ({ kind: "entry", entry }));
    return withLocalMarkers(displayedEntries);
  }, [
    searching,
    matchedEntries,
    financialTabHistory,
    effectiveShowFull,
    displayedEntries,
    visibleEntries,
    sharedSettlements,
    boundaries.length,
    withLocalMarkers,
    currencyPeriods,
    person?.currency,
    selectedCurrency,
  ]);
  // Settlement lines describe chronological chapters. Alternate view ordering
  // must never place those lines beside an unrelated amount or reversed date.
  const historyItems = useMemo<HistoryItem[]>(() => {
    const sort = tallyFilter.sort;
    const tallies =
      sort === "recent"
        ? allHistoryItems
        : sortTallyEntries(
            allHistoryItems.flatMap((item) => (item.kind === "entry" ? [item.entry] : [])),
            sort,
            selectedCurrency,
          ).map((entry) => ({ kind: "entry" as const, entry }));
    const withGone = (items: HistoryItem[]) =>
      keepPlaces(
        items,
        matchedGone.flatMap(({ entry, above, notSent }) =>
          notSent ? [] : [{ item: { kind: "entry" as const, entry }, above }],
        ),
        {
          keyOf: historyKey,
          timeOf: (item) =>
            item.kind === "entry"
              ? item.entry.created_at
              : item.kind === "note"
                ? item.note.createdAt
                : null,
        },
      );
    if (matchedNotes.length === 0) return withGone(tallies);
    const ascending = sort === "date_asc";
    const notes = matchedNotes
      .map((note) => ({ kind: "note" as const, note }))
      .sort((a, b) => (a.note.createdAt - b.note.createdAt) * (ascending ? 1 : -1));
    if (sort === "amount_asc" || sort === "amount_desc") return withGone([...tallies, ...notes]);
    // Keep the existing settlement chapter order while weaving in the notes.
    const merged: HistoryItem[] = [];
    let index = 0;
    for (const tally of tallies) {
      const stamp = historyStamp(tally);
      while (
        index < notes.length &&
        (ascending ? notes[index].note.createdAt <= stamp : notes[index].note.createdAt >= stamp)
      )
        merged.push(notes[index++]);
      merged.push(tally);
    }
    return withGone(merged.concat(notes.slice(index)));
  }, [allHistoryItems, matchedNotes, matchedGone, tallyFilter.sort, selectedCurrency]);
  onScreen.current = {
    keys: historyItems.map(historyKey),
    failedKeys: matchedFailedTallies.map(({ id }) => id),
    left: leftAfter,
  };
  // Retain only Android rows already shown in this screen's active chapter.
  // Repeated filtering can reuse native text views; settled/deleted/moved rows
  // leave the authoritative chapter immediately and are never cached snapshots.
  const reuseTallyRows = Platform.OS === "android";
  const tallyRowsOwner = useRef({ scope: layoutKey, ids: [] as string[], alive: true });
  if (tallyRowsOwner.current.scope !== layoutKey)
    tallyRowsOwner.current = { scope: layoutKey, ids: [], alive: true };
  const tallyRowsLease = tallyRowsOwner.current;
  useEffect(() => {
    tallyRowsLease.alive = true;
    return () => {
      tallyRowsLease.alive = false;
    };
  }, [tallyRowsLease]);
  const renderedHistory = useMemo(() => {
    const shown = historyItems.map((item, index) => ({ item, index, hidden: false }));
    if (!reuseTallyRows) return shown;
    const universe = new Map(
      chapterEntries.filter((entry) => entry.deleted_at == null).map((entry) => [entry.id, entry]),
    );
    const visible = new Set(
      historyItems.flatMap((item) => (item.kind === "entry" ? [item.entry.id] : [])),
    );
    const hiddenIds = tallyRowsLease.ids.filter((id) => !visible.has(id) && universe.has(id));
    tallyRowsLease.ids = [...visible].filter((id) => universe.has(id)).concat(hiddenIds);
    return [
      ...shown,
      ...hiddenIds.map((id) => ({
        item: { kind: "entry" as const, entry: universe.get(id)! },
        index: -1,
        hidden: true,
      })),
    ];
  }, [historyItems, chapterEntries, reuseTallyRows, tallyRowsLease]);
  const [drawn, setDrawn] = useState({ scope: layoutKey, rows: FIRST_ROWS });
  const targetIndex = targetId
    ? historyItems.findIndex((item) => item.kind === "entry" && item.entry.id === targetId)
    : -1;
  const rowLimit = Math.max(drawn.scope === layoutKey ? drawn.rows : FIRST_ROWS, targetIndex + 1);
  const rowsLeft = ready && renderedHistory.length > rowLimit;
  useEffect(() => {
    if (!rowsLeft) return;
    const step = setTimeout(
      () => startTransition(() => setDrawn({ scope: layoutKey, rows: rowLimit + MORE_ROWS })),
      0,
    );
    return () => clearTimeout(step);
  }, [rowsLeft, rowLimit, layoutKey]);
  type TallyRowAction = "open" | "select";
  const tallyRowActions = useRef({
    lease: tallyRowsLease,
    visible: new Map<string, Entry>(),
    allowed: new Map<string, ReadonlySet<TallyRowAction>>(),
    actions: {} as Partial<Record<TallyRowAction, (entry: Entry) => void | Promise<void>>>,
  });
  tallyRowActions.current = {
    lease: tallyRowsLease,
    visible: new Map(
      historyItems.flatMap((item) =>
        item.kind === "entry" ? [[item.entry.id, item.entry] as const] : [],
      ),
    ),
    allowed: new Map(),
    actions: {},
  };
  const runTallyRowAction = useCallback(
    (action: TallyRowAction, entry: Entry) => {
      const current = tallyRowActions.current;
      if (!tallyRowsLease.alive || current.lease !== tallyRowsLease) return;
      const fresh = current.visible.get(entry.id);
      if (!fresh || !current.allowed.get(entry.id)?.has(action)) return;
      return current.actions[action]?.(fresh);
    },
    [tallyRowsLease],
  );
  const openTallyRow = useCallback(
    (entry: Entry) => runTallyRowAction("open", entry),
    [runTallyRowAction],
  );
  const selectTallyRow = useCallback(
    (entry: Entry) => runTallyRowAction("select", entry),
    [runTallyRowAction],
  );
  const { run: runTallyAction, stopAsking } = tallyActions;
  const pressable = useRef({ places, rights });
  pressable.current = { places, rights };
  /** Not hidden by a search, and not changed since it was drawn. */
  const stands = useCallback((entry: Entry, button: RecordButton) => {
    const { places, rights } = pressable.current;
    const at = places.get(entry.id);
    const listed = removalEntries.current.has(entry.id);
    return (
      !!at &&
      (!listed || tallyRowActions.current.visible.has(entry.id)) &&
      offers(viewOf(at, rights), button)
    );
  }, []);
  /** Every button of every opened tally. */
  const actOnTally = useCallback(
    (entry: Entry, button: RecordButton) => {
      // A tally that is gone has only Undo or Record again, and they know it themselves.
      const gone = !pressable.current.places.has(entry.id);
      if (
        (gone || stands(entry, button)) &&
        tallyRowsLease.alive &&
        tallyRowActions.current.lease === tallyRowsLease &&
        !selectionBusyRef.current &&
        !selectionContext.current.selecting &&
        screenIsCurrent()
      )
        runTallyAction(entry, button);
    },
    [tallyRowsLease, stands, screenIsCurrent, runTallyAction],
  );
  const openPhotos = useCallback(
    (entry: Entry) => {
      if (!screenIsCurrent()) return;
      router.push({
        pathname: "/entry/[id]/attachments",
        params: {
          id: entry.id,
          vaultId: activeVaultId ?? "",
          scope: entry.tab ? "shared" : "private",
        },
      });
    },
    [router, activeVaultId, screenIsCurrent],
  );
  // Selection is shared UI; private deletion and mutual removal stay separate commands.
  // Eligibility spans this contact's full history. Search filters only decide
  // which eligible rows Select all toggles; already selected rows stay selected.
  const selecting =
    selectionScope === flowScope && ready && roleResolved && canDelete;
  const selectableEntries = useMemo(
    () => (ready && roleResolved ? displayedEntries.filter(({ id }) => deletable.has(id)) : []),
    [ready, roleResolved, displayedEntries, deletable],
  );
  const selectableIds = useMemo(
    () => new Set(selectableEntries.map((entry) => entry.id)),
    [selectableEntries],
  );
  const selectedEntries = selecting
    ? selectableEntries.filter((entry) => selectedEntryIds.has(entry.id))
    : [];
  // Some can be deleted here, for the others the other side is asked.
  const selectedDeletable = selectedEntries.filter(({ id }) => deletable.get(id) === "delete");
  const removalEntrySnapshot = useMemo(
    () => new Map(displayedEntries.map((entry) => [entry.id, entry])),
    [displayedEntries],
  );
  const removalEntries = useRef(removalEntrySnapshot);
  removalEntries.current = removalEntrySnapshot;
  const removalAllowed = (entry: Entry) =>
    sharedAuthority.current.remove &&
    deletable.get(entry.id) === "askDelete" &&
    Number.isSafeInteger(entry.tab?.rev);
  const removalAllowedRef = useRef(removalAllowed);
  removalAllowedRef.current = removalAllowed;
  const selectedRemovalEntries = selectedEntries.filter(removalAllowed);
  const visibleSelectableEntries = historyItems.flatMap((item) =>
    item.kind === "entry" && selectableIds.has(item.entry.id) ? [item.entry] : [],
  );
  const allVisibleSelected =
    visibleSelectableEntries.length > 0 &&
    visibleSelectableEntries.every((entry) => selectedEntryIds.has(entry.id));
  const selectionSummaries = selectedEntriesByCurrency(
    selectedEntries,
    person?.currency ?? selectedCurrency,
  );
  const selectionContext = useRef({ scope: flowScope, selecting, eligible: selectableIds });
  selectionContext.current = { scope: flowScope, selecting, eligible: selectableIds };
  const closeSelection = useCallback(() => {
    if (selectionBusyRef.current) return;
    selectionConfirmationVersion.current++;
    selectionContext.current.selecting = false;
    setSelectionScope(null);
    setSelectedEntryIds(new Set());
    removalConfirmationRef.current = null;
    setRemovalConfirmation(null);
    stopAsking();
  }, [stopAsking]);
  useEffect(() => {
    if (!selecting) {
      setSelectionScope(null);
      setSelectedEntryIds((before) => (before.size ? new Set() : before));
      return;
    }
    setSelectedEntryIds((before) => {
      const next = new Set([...before].filter((entryId) => selectableIds.has(entryId)));
      return next.size === before.size ? before : next;
    });
    // A remote settlement or deletion can remove the last eligible row.
    if (!selectableIds.size && !selectionBusyRef.current) closeSelection();
  }, [selecting, selectableIds, closeSelection]);
  useEffect(() => closeSelection(), [entryId, notificationKey, closeSelection]);
  useFocusEffect(
    useCallback(() => {
      return () => {
        // Stop a pending batch before its next write if navigation changes.
        selectionContext.current.selecting = false;
        setSelectionScope(null);
        setSelectedEntryIds(new Set());
        selectionConfirmationVersion.current++;
        setDateSheetVisible(false);
        setSendSheet(null);
        setSheetFor(null);
        removalConfirmationRef.current = null;
        setRemovalConfirmation(null);
        dismissSearchKeyboard();
      };
    }, [dismissSearchKeyboard, flowScope]),
  );
  const visibleRemovalConfirmation =
    removalConfirmation && removalIsCurrent(removalConfirmation) ? removalConfirmation : null;
  useEffect(() => {
    if (removalConfirmation && !removalIsCurrent(removalConfirmation)) {
      removalConfirmationRef.current = null;
      setRemovalConfirmation(null);
    }
  }, [
    removalConfirmation,
    flowScope,
    filterEpoch,
    canDelete,
    roleResolved,
    removalIdentity.current,
  ]);
  useEffect(() => {
    removalRequests.current.clear();
  }, [flowScope, removalIdentity.current]);
  const loadMoreCustomerNoteHistory = useCallback(
    async (cursor: string) => {
      const vault = getActiveVaultIdSyncMaybe();
      if (!vault || !screenIsCurrent()) return null;
      const selfIds = await resolveAccountIdCandidates(getAccountIdSync());
      if (!screenIsCurrent()) return null;
      return applyEventMutex.runExclusive(async () => {
        if (!screenIsCurrent()) return null;
        const page = await getPersonNoteHistory(vault, id, selfIds, cursor);
        return screenIsCurrent() ? page : null;
      });
    },
    [id, screenIsCurrent],
  );
  const tallyInteractionEnabled =
    loaded &&
    person?.id === id &&
    ready &&
    !selectionBusy &&
    !sheetFor &&
    !tallyActions.asking &&
    !signingIn &&
    !dateSheetVisible &&
    !askLangVisible &&
    !exportSheetVisible &&
    !sendSheet &&
    !inviteVisible &&
    !linkedSheetVisible &&
    !confirmUnlink &&
    !confirmSettle &&
    !showSettledListPrompt &&
    !visibleRemovalConfirmation;
  const allBalanceRows = person ? personCurrencyRows(person) : [];
  /** Until the tallies are read, Home's row says whether an account is settled. */
  const balanceStateOf = (row: PersonWithBalance) => {
    const period = ready
      ? currencyPeriods.find((period) => period.currency === (row.currency ?? selectedCurrency))
      : undefined;
    const state = currencyBalanceState(row, period);
    return ready ? state : { ...state, settled: row.is_settled === 1 && row.balance === 0 };
  };
  const balanceStates = allBalanceRows.map((row) => ({ row, ...balanceStateOf(row) }));
  const meaningfulBalances = balanceStates.filter((state) => state.active);
  const canCheckBalances =
    roleResolved &&
    !!activeVaultId &&
    !isLimitedVault(activeVaultId) &&
    loaded &&
    !loadFailed &&
    ready &&
    meaningfulBalances.length > 0;
  // Overflow actions run after their menu closes. Another dialog can own
  // the window by then. Never leave a comparison underneath it to return later.
  const comparing =
    checkScope === flowScope && canCheckBalances && tallyInteractionEnabled && !selecting;
  useEffect(() => {
    if (checkScope && !comparing) closeComparison();
  }, [checkScope, comparing, closeComparison]);
  const tallyDirectionEnabled = tallyInteractionEnabled && !selecting && !comparing;
  const tallyInteraction = useRef({
    filter: tallyFilter,
    hasFilters: tallyFiltersApplied,
    codes: tallyCurrencyCodes,
    enabled: tallyInteractionEnabled,
    directionEnabled: tallyDirectionEnabled,
  });
  tallyInteraction.current = {
    filter: tallyFilter,
    hasFilters: tallyFiltersApplied,
    codes: tallyCurrencyCodes,
    enabled: tallyInteractionEnabled,
    directionEnabled: tallyDirectionEnabled,
  };
  const filterIsCurrent = () => screenIsCurrent() && filterOwnership.current.epoch === filterEpoch;
  // Native layout may run only once, while the form still covers the new row.
  const layoutIsCurrent = () =>
    filterOwnership.current.epoch === filterEpoch && layoutScope.current === flowScope;
  const changeTallyFilter = (next: TallyListFilter) => {
    if (!filterIsCurrent() || !tallyInteraction.current.enabled || selectionBusyRef.current) return;
    setTallyView({
      scope: flowScope,
      filter: normalizeTallyListFilter(next, tallyInteraction.current.codes),
    });
  };
  const clearTallyFilters = () => {
    if (!filterIsCurrent() || !tallyInteraction.current.enabled || selectionBusyRef.current) return;
    if (!tallyInteraction.current.hasFilters) return;
    setTallyView({ scope: flowScope, filter: DEFAULT_TALLY_LIST_FILTER });
    setDateRange(null);
  };
  const changeTallyCardDirection = (
    direction: Exclude<TallyDirectionFilter, "all">,
    currency: string,
    onInteract: () => void,
  ) => {
    const current = tallyInteraction.current;
    if (!filterIsCurrent() || !current.directionEnabled) return;
    onInteract();
    changeTallyFilter(toggleTallyCardFilter(current.filter, direction, currency, current.codes));
    dismissSearchKeyboard();
  };
  const changeTallySwipeDirection = (side: "all" | "collect" | "pay") => {
    const current = tallyInteraction.current;
    if (!filterIsCurrent() || !current.directionEnabled || compactDock) return;
    changeTallyFilter(
      side === "all"
        ? { ...current.filter, direction: "all", currencies: [] }
        : swipeTallyDirection(
            current.filter,
            side === "collect" ? "received" : "gave",
            current.codes,
          ),
    );
  };
  useRouteFocusEffect(
    useCallback(
      () => () => {
        filterOwnership.current.epoch++;
      },
      [],
    ),
  );
  const startSelection = useCallback(
    (entry?: Entry) => {
      if (
        selectionBusyRef.current ||
        !selectableIds.size ||
        !selectionContext.current.eligible.size ||
        !screenIsCurrent() ||
        selectionContext.current.scope !== flowScope ||
        (entry != null && !selectionContext.current.eligible.has(entry.id))
      )
        return;
      dismissSearchKeyboard();
      setSheetFor(null);
      setDateSheetVisible(false);
      setSelectionScope(flowScope);
      setSelectedEntryIds(new Set(entry && selectableIds.has(entry.id) ? [entry.id] : []));
    },
    [selectableIds, flowScope, screenIsCurrent, dismissSearchKeyboard],
  );
  const toggleSelection = useCallback(
    (entry: Entry) => {
      if (
        selectionBusyRef.current ||
        !screenIsCurrent() ||
        !selectionContext.current.selecting ||
        !selectionContext.current.eligible.has(entry.id)
      )
        return;
      setSelectedEntryIds((before) => {
        const next = new Set(before);
        if (next.has(entry.id)) next.delete(entry.id);
        else next.add(entry.id);
        return next;
      });
    },
    [screenIsCurrent],
  );
  useRouteFocusEffect(
    useCallback(() => {
      const back = BackHandler.addEventListener("hardwareBackPress", () => {
        if (!selectionContext.current.selecting) return false;
        closeSelection();
        return true;
      });
      return () => back.remove();
    }, [closeSelection]),
  );
  visibleReviewIds.current = new Set(
    historyItems.flatMap((item) => (item.kind === "entry" ? [item.entry.id] : [])),
  );
  const canSettleWithRole = (period: CurrencyPeriod) =>
    canAmend && canSettlePeriod(period);
  const settleablePeriods = currencyPeriods.filter(canSettleWithRole);
  // While a deletion can still be undone, this is not the moment to close the account.
  const canSettle = settleablePeriods.length > 0 && goneTallies.length === 0;
  const settlementTarget = currencyPeriods.find(
    (period) => period.currency === (settleCurrency ?? person?.currency ?? selectedCurrency),
  );

  // The question stays while it is written, and then asks the second one in its place.
  async function onSettle() {
    if (settlingRef.current) return;
    if (
      !person ||
      !screenIsCurrent() ||
      !settlementTarget ||
      !canSettleWithRole(settlementTarget)
    ) {
      setConfirmSettle(false);
      return;
    }
    const target = settlementTarget;
    settlingRef.current = true;
    setSettling(true);
    try {
      // Both paths recheck the balance under their authoritative transaction.
      // Shared boundaries use sequence; private boundaries use recording time.
      if (target.financialTab) {
        if (target.financialTab.closed_at != null) throw new TabClosedError();
        const throughSeq = Math.max(
          0,
          ...target.entries
            .filter((entry) => entry.tab?.tab_id === target.financialTab!.tab_id)
            .map((e) => e.tab?.seq ?? 0),
        );
        if (
          !settlementRequest.current ||
          settlementRequest.current.throughSeq !== throughSeq ||
          settlementRequest.current.tabId !== target.financialTab.tab_id
        ) {
          settlementRequest.current = {
            id: Crypto.randomUUID(),
            throughSeq,
            tabId: target.financialTab.tab_id,
          };
        }
        await settleSharedTab(target.financialTab, settlementRequest.current.id);
        settlementRequest.current = null;
      } else {
        const chapter = currencyChapter(target);
        const settledAtMs = Math.max(Date.now(), ...chapter.map((e) => entryRecordedAt(e) + 1));
        await appendEntrySettled({
          relationshipId: chapter[0].relationship_id,
          currency: target.currency,
          settledAtMs,
        });
      }
      if (!screenIsCurrent()) return;
      setHistoryDisclosure({ key: layoutKey, expanded: false });
      toast.push(
        currencyPeriods.length > 1
          ? `${t("person.settle.done")} · ${getCurrencyLabel(target.currency)}`
          : t("person.settle.done"),
        "success",
      );
      const vault = getActiveVaultIdSyncMaybe();
      const account = getAccountIdSync();
      if (vault) {
        const showChoice = await applyEventMutex.runExclusive(async () => {
          if (!screenIsCurrent()) return false;
          const [updated, pins] = await Promise.all([
            getPerson(id, selectedCurrency, { allCurrencies: true }),
            getAppMeta(customerPinsKey(account, vault)).catch(() => null),
          ]);
          return !!updated && isSettledCustomer(updated) && !parseCustomerIds(pins).has(id);
        }).catch(() => false);
        if (showChoice && screenIsCurrent()) {
          settledPromptAt.current = Date.now();
          setSettledListPrompt(flowScope);
          setConfirmSettle(false);
        }
      }
      setConfirmSettle(false);
      await load();
    } catch (err) {
      if (err instanceof TabApiError || err instanceof TabInputError) {
        const code = err.code;
        toast.push(
          t(
            code === "credit_confirmation_pending"
              ? "tab.settle.pending"
              : code === "settlement_not_zero"
                ? "person.settle.notZero"
                : code === "settlement_pending"
                  ? "tab.settle.pending"
                  : code === "stale_settlement" || code === "settlement_empty"
                    ? "tab.settle.changed"
                    : "tab.settle.failed",
          ),
          "error",
        );
        if (target.financialTab) requestTabSync(target.financialTab.tab_id);
        await load();
      } else if (err instanceof SettleNotZeroError) {
        toast.push(t("person.settle.notZero"), "error");
        await load(); // refresh — the balance the user saw was stale
      } else if (err instanceof UnsentHawalaError) {
        toast.push(t("person.hawalaUnsent"), "error");
      } else if (err instanceof RoleGateRejectionError) {
        toast.push(t("entry.roleDenied"), "error");
      } else {
        console.warn("[person] settle failed", err);
        toast.push(t("person.settle.failed"), "error");
      }
    } finally {
      settlingRef.current = false;
      if (loadMounted.current) {
        setSettling(false);
        setConfirmSettle(false);
      }
    }
  }

  async function saveSettledListChoice(hidden: boolean) {
    const vault = getActiveVaultIdSyncMaybe();
    const account = getAccountIdSync();
    if (!vault || !screenIsCurrent() || settledListSaving.current) return;
    // The second tap of a double tap on the first question is not an answer to this one.
    if (showSettledListPrompt && Date.now() - settledPromptAt.current < DESTRUCTIVE_ARM_MS) return;
    settledListSaving.current = true;
    setSettledListPrompt(null);
    try {
      const saved = await applyEventMutex.runExclusive(async () => {
        if (!screenIsCurrent()) return false;
        const updated = hidden ? await getPerson(id, selectedCurrency, { allCurrencies: true }) : null;
        if (hidden && (!updated || !isSettledCustomer(updated))) return false;
        const key = hiddenSettledCustomersKey(account, vault);
        const next = new Set(parseCustomerIds(await getAppMeta(key)));
        if (!screenIsCurrent()) return false;
        if (hidden) next.add(id);
        else next.delete(id);
        await setAppMeta(key, JSON.stringify([...next]));
        return true;
      });
      if (!screenIsCurrent()) return;
      if (!saved) {
        await load();
        return;
      }
      setSettledListPreference({ scope: flowScope, hidden });
      await load();
    } catch {
      if (screenIsCurrent()) toast.push(t("person.settle.visibility.failed"), "error");
    } finally {
      settledListSaving.current = false;
    }
  }

  // Send the WhatsApp ping in the given message language (already resolved
  // from Kaata settings, or picked in the ask-sheet).
  const sendPing = async (lang?: LocaleCode) => {
    if (!person || !screenIsCurrent() || pingBusyRef.current || (lang == null && askLangVisible))
      return;
    if (currencyPeriods.length === 0 || person.id !== id || !ready) return;
    const vault = getActiveVaultIdSyncMaybe();
    if (!vault) return;
    const account = getAccountIdSync();
    const recipient = { id: person.id, name: person.name, phone: person.phone };
    const sender = self;
    const periods = currencyPeriods;
    pingBusyRef.current = true;
    const controller = new AbortController();
    pingAbortRef.current = controller;
    const current = () => {
      const valid =
        pingAbortRef.current === controller &&
        !controller.signal.aborted &&
        getActiveVaultIdSyncMaybe() === vault &&
        getAccountIdSync() === account &&
        screenIsCurrent();
      if (!valid) controller.abort();
      return valid;
    };
    setPingStage("preparing");
    try {
      // Read this Kaata's current preference for each send, including a send
      // resumed after the message-language picker closes.
      const includeBillLink = await getBillLinksEnabled(vault);
      if (!current()) return;
      if (
        periods.some(
          (period) =>
            period.person.tab_unsynced === 1 ||
            (includeBillLink &&
              period.priorPeriods.some((prior) => prior.link.last_synced_at == null)),
        )
      ) {
        toast.push(t("tab.notDownloaded"), "info");
        return;
      }
      const preferences = await getBillPreferences(vault, recipient.id);
      if (!current()) return;
      if (lang == null) {
        const pref = preferences.language;
        if (pref === "ask") {
          pingLanguageChosen.current = false;
          setAskLangVisible(true);
          return;
        }
        lang = resolveShareLang(pref);
      }
      // A plain balance reminder never builds a bill or traverses earlier
      // books. Both modes use the same coherent, unfiltered current balances.
      const statements = includeBillLink
        ? periods.map((period) => ({
            currency: period.currency,
            balance: period.person.balance,
            entries: period.entries,
            history: [
              {
                kind: "pre_link" as const,
                entries: period.before,
                settledBoundaries: period.boundaries,
              },
              ...period.priorPeriods.map((prior) => ({
                kind: "closed_shared" as const,
                entries: prior.entries,
                settlements: prior.settlements,
              })),
            ],
            // A shared opening already carries the earlier private balance.
            settled: period.financialTab
              ? { settledChapters: 0, settledBoundaryMs: null, settledBoundaries: [] }
              : {
                  settledChapters: period.settlement.count,
                  settledBoundaryMs: period.settlement.lastSettledAtMs,
                  settledBoundaries: period.boundaries,
                },
          }))
        : periods.map((period) => ({
            currency: period.currency,
            balance: period.person.balance,
            entries: [],
          }));
      const messageLanguage = lang;
      const messageTemplate = preferences.messages[messageLanguage];
      let approvedMedia: ApprovedBillMedia | undefined;
      const editMessage = async (initialMessage: string) => {
        const leaving = pingSheetGoneAt.current - Date.now();
        if (leaving > 0) await new Promise((resolve) => setTimeout(resolve, leaving));
        if (!current()) return null;
        const message = await new Promise<string | null>((resolve) => {
          const abort = () => resolve(null);
          controller.signal.addEventListener("abort", abort, { once: true });
          setPingEditor({
            initialMessage,
            lang: messageLanguage,
            includeBillLink,
            loadMedia: includeBillLink
              ? (retry) => reviewBillMedia(vault, statements, current, retry)
              : undefined,
            onCancel: () => controller.abort(),
            onConfirm: (text, media) => {
              if (!current()) return;
              approvedMedia = media;
              resolve(text);
            },
          });
        });
        if (pingAbortRef.current === controller && loadMounted.current) setPingEditor(null);
        if (!current() || !message?.trim()) return null;

        // The user may have been editing while another phone updated the
        // balance or disabled public bills. Recheck before publishing anything.
        const [linksNow, preferencesNow] = await Promise.all([
          getBillLinksEnabled(vault),
          getBillPreferences(vault, recipient.id),
        ]);
        if (!current()) return null;
        const latest = pingSource.current;
        if (
          linksNow !== includeBillLink ||
          isLimitedVault(vault) ||
          preferencesNow.language !== preferences.language ||
          preferencesNow.messages[messageLanguage] !== messageTemplate ||
          latest.person?.id !== recipient.id ||
          latest.person.name !== recipient.name ||
          latest.person.phone !== recipient.phone ||
          billSenderName(latest.self) !== billSenderName(sender) ||
          latest.currencyPeriods.length !== periods.length ||
          latest.currencyPeriods.some((period, index) =>
            period.currency !== periods[index].currency ||
            period.person.balance !== periods[index].person.balance ||
            period.person.tab_unsynced === 1 ||
            period.tab?.tab_id !== periods[index].tab?.tab_id
          )
        ) {
          controller.abort();
          toast.push(t("share.edit.changed"), "info");
          return null;
        }
        return message;
      };
      const ok = await shareKaataCurrenciesViaWhatsApp(
        recipient,
        sender,
        statements,
        lang,
        (stage) => {
          if (current()) setPingStage(stage);
        },
        controller.signal,
        {
          includeBillLink,
          messageTemplate,
          editMessage,
          billMedia: includeBillLink
            ? async () => {
                if (!current()) throw new BillMediaShareError();
                if (!approvedMedia) return null;
                try {
                  return await approvedMedia();
                } catch {
                  throw new BillMediaShareError();
                }
              }
            : undefined,
        },
      );
      if (!ok && current()) toast.push(t("share.whatsappUnavailable"), "error");
    } catch (err) {
      if (current()) {
        if (err instanceof BillMediaShareError) {
          toast.push(t("share.media.sendFailed"), "error");
        } else {
          console.warn("[person] WhatsApp reminder failed", err);
          toast.push(t("share.whatsappUnavailable"), "error");
        }
      }
    } finally {
      if (pingAbortRef.current === controller) {
        pingAbortRef.current = null;
        pingBusyRef.current = false;
        if (loadMounted.current) setPingStage(null);
      }
    }
  };

  useReminderPing({
    actionKey: reminderActionKey,
    reminderId,
    personId: id,
    vaultId: getActiveVaultIdSyncMaybe(),
    ownerScope: reminderOwnerScope(),
    ready:
      loaded &&
      !loadFailed &&
      person?.id === id &&
      entries.length > 0 &&
      ready,
    busy: pinging || askLangVisible || !!sendSheet,
    onStart: () => {
      if (pingBusyRef.current || askLangVisible) return;
      setPingNudge(false);
      void sendPing();
    },
    onCancel: cancelPing,
  });

  // The link load() last found (open OR closed), for the marks below that
  // must not wait on state.
  const latestLink = useRef<TabLink | null>(null);
  const latestLinks = useRef<{ scope: string; links: TabLink[] }>({ scope: "", links: [] });
  const detailsRef = useRef(details);
  detailsRef.current = details;
  const { show: showNotes } = tallyNotes;
  const focused = useRef(false);
  const savedRead = useRef<{
    scope: string;
    reading: Promise<TabLink | null>;
    present?: () => void;
  } | null>(null);

  // Returns the contact's latest tab link — open OR closed — so the focus
  // effect and the pull listener can ask for a sync and mark the tab's
  // notices seen without waiting on state; every other caller ignores it.
  const readPage = useCallback(async function readPage(): Promise<TabLink | null> {
    const generation = ++loadGeneration.current;
    const account = getAccountIdSync(),
      vault = getActiveVaultIdSyncMaybe();
    const currency = getCurrentCurrencyCode();
    const scope = `${account ?? "local"}:${vault ?? "none"}:${id}:${currency}`;
    const current = () =>
      loadMounted.current &&
      generation === loadGeneration.current &&
      getCurrentCurrencyCode() === currency &&
      getAccountIdSync() === account &&
      getActiveVaultIdSyncMaybe() === vault;
    // A session can end during the push after Save. Only the newest read
    // may retry, and a covered page leaves that retry to its focus effect.
    const stale = () => {
      if (loadMounted.current && generation === loadGeneration.current &&
          getAccountIdSync() !== account && getActiveVaultIdSyncMaybe() === vault) {
        savedRead.current = null;
        if (focused.current && readState.current !== "ready") return readPage();
      }
      return null;
    };
    if (!id) {
      if (current()) {
        setFlowHistory(null);
        setLoaded(true);
      }
      return null;
    }
    const epoch = reviewEpoch.current;
    // Guarded — an unhandled rejection here previously left the screen on
    // a permanent blank state with setLoaded never flipping.
    try {
      // Bind the displayed entries and settlement markers to one revision.
      // Tab pulls and local writers use this same lock; otherwise a newer
      // link revision could silently authorize clearing entries never shown.
      const {
        p,
        list,
        s,
        settle,
        bounds,
        tl,
        before,
        refused,
        sharedMarkers,
        relationshipId,
        periods,
        writableCurrencies,
        note,
        hiddenSettled,
        enabled,
      } = await applyEventMutex.runExclusive(async () => {
        const read = customerLedgerRead(id);
        const [allPerson, list, s, enabledCurrencies, openLinks, note, hiddenRaw] = await Promise.all([
          getPerson(id, currency, read),
          listEntries(id, currency, read),
          getLocalSelf(),
          vault ? getPersonEnabledCurrencies(vault, id) : Promise.resolve([]),
          listOpenTabLinksForPerson(id),
          vault
            ? resolveAccountIdCandidates(account).then((selfIds) =>
                getPersonNoteDetails(vault, id, selfIds),
              )
            : Promise.resolve(null),
          vault ? getAppMeta(hiddenSettledCustomersKey(account, vault)).catch(() => null) : null,
        ]);
        const rows = allPerson ? personCurrencyRows(allPerson) : [];
        const details = await Promise.all(
          rows.map(async (row) => {
            const code = row.currency ?? currency;
            const [settlement, boundaries, tab, financialTab] = await Promise.all([
              getSettlementSummary(id, code),
              listSettlementBoundaries(id, code),
              read.latestLink(code),
              getFinancialTabLinkForPerson(id, code),
            ]);
            const ledgerTab = financialTab === undefined ? tab : financialTab;
            const [before, refused, sharedSettlements, priorPeriods, scopedSettlements] = tab
              ? await Promise.all([
                  listPreLinkEntries(tab),
                  listFailedTabEntries(tab.relationship_id, {
                    excludeCreditRefused: true,
                    currency: code,
                  }),
                  ledgerTab ? listTabSettlements(ledgerTab.tab_id) : Promise.resolve([]),
                  listArchivedSharedPeriodsForExport(id, code, { latestLink: read.latestLink }),
                  listScopedTabSettlements(tab.tab_id),
                ])
              : [[], [], [], [], []];
            const periodEntries = list.filter((entry) => (entry.currency ?? currency) === code);
            const sharedSettlementsByTab = new Map<string, TabSettlement[]>();
            for (const marker of scopedSettlements) {
              const own = sharedSettlementsByTab.get(marker.tab_id) ?? [];
              own.push(marker);
              sharedSettlementsByTab.set(marker.tab_id, own);
            }
            if (ledgerTab) sharedSettlementsByTab.set(ledgerTab.tab_id, sharedSettlements);
            const knownLinks = new Map(
              [tab, ledgerTab, ...priorPeriods.map((prior) => prior.link)].flatMap((link) =>
                link ? [[link.tab_id, link] as const] : [],
              ),
            );
            const sourceIds = new Set([
              ...periodEntries.flatMap((entry) => (entry.tab?.tab_id ? [entry.tab.tab_id] : [])),
              ...sharedSettlementsByTab.keys(),
            ]);
            const sourceLinks = (
              await Promise.all(
                [...sourceIds].map(
                  async (tabId) => knownLinks.get(tabId) ?? (await getTabLink(tabId, vault)),
                ),
              )
            ).filter(
              (source): source is TabLink =>
                !!source &&
                source.vault_id === vault &&
                source.currency === code &&
                source.relationship_id === (tab ?? ledgerTab)?.relationship_id,
            );
            return {
              currency: code,
              person: row,
              entries: periodEntries,
              settlement,
              boundaries,
              tab,
              financialTab: ledgerTab,
              before,
              refused,
              sharedSettlements,
              sharedSettlementsByTab,
              sourceLinks,
              priorPeriods: await Promise.all(
                priorPeriods.map(async (prior) => ({
                  ...prior,
                  settlements: await listTabSettlements(prior.link.tab_id),
                })),
              ),
            };
          }),
        );
        const primary = details.find((detail) => detail.currency === currency) ?? details[0];
        const p = primary ? { ...primary.person, currency_balances: [...rows] } : allPerson;
        return {
          p,
          list,
          s,
          settle: primary?.settlement ?? { count: 0, lastSettledAtMs: null },
          bounds: primary?.boundaries ?? [],
          tl: primary?.tab ?? null,
          before: details.flatMap((detail) => detail.before),
          refused: details.flatMap((detail) => detail.refused),
          sharedMarkers: primary?.sharedSettlements ?? [],
          // A link can outlive the customer's last tally.
          relationshipId: list[0]?.relationship_id ?? primary?.tab?.relationship_id ??
            (allPerson && vault ? await getActiveRelationshipIdForPerson(id) : null),
          periods: details,
          writableCurrencies: enabledCurrencies.filter((code) => {
            const tab =
              details.find((period) => period.currency === code)?.tab ??
              openLinks.find((candidate) => candidate.group_id && candidate.closed_at == null);
            return canWriteSharedTallies(tab?.closed_at == null ? tab : null);
          }),
          note,
          hiddenSettled: parseCustomerIds(hiddenRaw).has(id),
          enabled: enabledCurrencies,
        };
      });
      if (!current()) return stale();
      // What hangs on the tallies, who wrote them, the notes and what I may do: all of
      // it is on the screen in the same moment as the tallies, never one after another.
      const visitScope = `${account ?? "local"}:${vault ?? "none"}:${id}`;
      const [pendingSetup, readDetails, notes] = await Promise.all([
        account && p && !periods.some(({ tab }) => tab && tab.closed_at == null)
          ? getPendingContactGroupSettings(id).catch(() => null)
          : null,
        vault && p
          ? readCustomerDetails({
              scope: visitScope,
              vaultId: vault,
              personId: id,
              accountId: account,
              entries: [...list, ...before],
              links: periods.flatMap(periodLinks),
              previous: detailsRef.current,
            })
          : null,
        vault && p ? listTallyNotes(vault, id).catch(() => null) : null,
        vault && p
          ? prepareCustomerCredit(
              id,
              vault,
              periods.map((period) => period.currency),
            )
          : null,
      ]);
      if (!current()) return stale();
      const flows = new Map(
        periods.map((period) => [period.currency, summarizeCurrencyTallyFlows(period)]),
      );
      setUnfinishedSetup(pendingSetup ? { scope, requestId: pendingSetup.requestId } : null);
      setFlowHistory({ scope, summaries: flows });
      setPerson(p);
      setDetails(readDetails);
      if (notes) showNotes(visitScope, notes);
      setSettledListPreference({ scope, hidden: hiddenSettled });
      setCustomerNote({ scope, value: note });
      setCurrencyPeriods(periods);
      setEntryCurrencies({ scope, codes: writableCurrencies, enabled });
      setEntries(list);
      setLinkRelation(relationshipId);
      // Reveal a newly saved tally even if the previous filter would hide it. It is
      // drawn open, with Edit and Delete under it: this is when a mistake is noticed.
      const savedScope = vault ? { accountId: account, vaultId: vault } : undefined;
      const saved = peekSavedEntry(id, savedScope);
      const written = saved && list.find((entry) => entry.id === saved);
      if (saved && written) {
        setSavedCard({ scope, id: saved, currency: written.currency ?? currency });
        if (searchingRef.current && searchedAfterSave.current !== saved) {
          setSearchQuery("");
          setDateRange(null);
          setTallyView({ scope, filter: DEFAULT_TALLY_LIST_FILTER });
        }
        setOpened({ scope, id: saved, key: saved, show: false });
        setPingNudge(!written.tab);
      }
      const presentSave = () => {
        const savedId = takeSavedEntry(id, savedScope);
        if (!savedId) return;
        // Only an actual save can seed the offer. A slow first sync can
        // finish on this screen, but a later visit must not bring it back.
        const shared = savedSharedTally(savedId, list, periods);
        setDueCandidate(
          shared && shared.vault_id === vault && account
            ? { scope, entryId: savedId, link: shared, expires: Date.now() + 120_000 }
            : null,
        );
      };
      if (focused.current) presentSave();
      else if (savedRead.current?.scope === scope) {
        savedRead.current.present = () => {
          presentSave();
          reviewSnapshot.current = compareTallyReviews(null, list).snapshot;
        };
      }
      // A save read started under the form may finish in the next focus epoch.
      if (
        (epoch === reviewEpoch.current || saved) &&
        focused.current &&
        AppState.currentState === "active"
      ) {
        const { snapshot, changes } = compareTallyReviews(reviewSnapshot.current, list);
        reviewSnapshot.current = snapshot;
        // A hidden search result or folded chapter must not produce feedback
        // for a tally the user wasn't looking at. Consuming the new snapshot
        // also prevents replay when that row is revealed later.
        const visible = changes.filter((change) => visibleReviewIds.current.has(change.entry.id));
        if (visible.length > 0) {
          const sequence = ++reviewSequence.current;
          setReviewHighlights(
            new Map(
              visible.map(({ entry, status }) => [entry.id, { key: `${id}:${sequence}`, status }]),
            ),
          );
          setHighlight((current) =>
            current && visible.some(({ entry }) => entry.id === current.id) ? null : current,
          );
          const first = visible[0];
          toastRef.current.push(
            visible.length === 1
              ? t(first.status === "accepted" ? "tab.feedback.accepted" : "tab.feedback.rejected", {
                  amount: bidiIsolate(
                    `${formatAmount(first.entry.amount_afn)} ${getCurrencyLabel(first.entry.currency ?? currency)}`,
                  ),
                })
              : (() => {
                  // Several at once: say how many went each way, so a
                  // rejection is not hidden inside "N reviewed" (audit #13).
                  const rejected = visible.filter((change) => change.status === "disputed").length;
                  const accepted = visible.length - rejected;
                  return rejected === 0
                    ? t("tab.feedback.manyAccepted", { count: accepted })
                    : accepted === 0
                      ? t("tab.feedback.manyRejected", { count: rejected })
                      : t("tab.feedback.mixed", { accepted, rejected });
                })(),
            "info",
          );
        }
      }
      setSelf(s);
      setSettlement(settle);
      setBoundaries(bounds);
      setSharedSettlements(sharedMarkers);
      setTabHistory(tl);
      latestLink.current = tl;
      latestLinks.current = {
        scope,
        links: [
          ...new Map(
            periods.flatMap((period) =>
              // Closed cached receipts stay available without keeping every
              // historical period on the five-second sync backstop.
              [period.tab, period.financialTab, ...liveSourceLinks(period)].flatMap((tab) =>
                tab ? [[tab.tab_id, tab] as const] : [],
              ),
            ),
          ).values(),
        ],
      };
      setPreLink(before);
      setRefusedTallies(refused);
      setLoadFailed(false);
      if (p && readDetails)
        rememberVisit(scope, p, {
          person: p,
          entries: list,
          self: s,
          settlement: settle,
          boundaries: bounds,
          sharedSettlements: sharedMarkers,
          periods,
          writable: writableCurrencies,
          enabled,
          flows,
          tab: tl,
          before,
          refused,
          note,
          notes,
          hiddenSettled,
          pendingSetup: pendingSetup?.requestId ?? null,
          details: readDetails,
        } satisfies CustomerPage);
      return tl;
    } catch (err) {
      if (!current()) return stale();
      if (!focused.current) savedRead.current = null;
      console.warn("[person] load failed", err);
      // The committed tally cannot be written again. Never offer the stale
      // balance and Add buttons if even the local read failed.
      if (vault && peekSavedEntry(id, { accountId: account, vaultId: vault })) setPerson(null);
      setLoadFailed(true);
      return null;
    } finally {
      if (current()) setLoaded(true);
      if (loadMounted.current && generation === loadGeneration.current) setReadingSave(false);
    }
  }, [id, selectedCurrency, showNotes]);

  const latestRead = useRef<Promise<TabLink | null> | null>(null);
  const load = useCallback(() => {
    latestRead.current = trackCustomerRead(readPage());
    return latestRead.current;
  }, [readPage]);
  const loadLatest = useCallback(async () => {
    // A coalesced ledger event or tab pull may supersede a save or deletion.
    let reading = load();
    await reading;
    while (loadMounted.current && latestRead.current && latestRead.current !== reading) {
      reading = latestRead.current;
      await reading;
    }
    if (!loadMounted.current) return;
    await new Promise<void>((done) => {
      const ticket = ++nextCommit.current;
      waitingForPage.current.set(ticket, done);
      setCommit(ticket);
    });
  }, [load]);
  // Even a cancelled form can uncover stale rows after a sync.
  const invalidateSavedRead = useCallback(() => {
    if (focused.current) return;
    savedRead.current = null;
    loadGeneration.current++;
    setReadingSave(true);
  }, []);
  useEffect(() => {
    if (!id || !activeVaultId) return;
    const scope = { accountId: customerAccount, vaultId: activeVaultId };
    const stop = onCustomerSaved(id, scope, async () => {
      if (focused.current) return loadLatest();
      setReadingSave(true);
      savedRead.current = {
        scope: `${customerScope}:${getCurrentCurrencyCode()}`,
        reading: load(),
      };
    });
    const unsubscribe = onLedgerApplied((vault) => {
      if (vault === activeVaultId) invalidateSavedRead();
    });
    return () => {
      stop();
      unsubscribe();
    };
  }, [id, activeVaultId, customerAccount, customerScope, load, loadLatest, invalidateSavedRead]);
  const dueReady =
    dueCandidate != null &&
    dueCandidate.scope === flowScope &&
    firstSharedTally(dueCandidate.entryId, entries, currencyPeriods)?.tab_id ===
      dueCandidate.link.tab_id &&
    !entries.find((entry) => entry.id === dueCandidate.entryId)?.tab?.local_pending;
  useEffect(() => {
    if (!dueCandidate || !dueReady) return;
    let active = true;
    let retry: ReturnType<typeof setTimeout> | undefined;
    const current = () =>
      active &&
      focused.current &&
      screenIsCurrent() &&
      AppState.currentState === "active" &&
      Date.now() < dueCandidate.expires;
    const claim = async (retryOnFailure: boolean) => {
      if (!current()) return;
      try {
        const show = await claimSharedDueOffer(dueCandidate.link, dueCandidate.entryId, current);
        if (show && current()) setOfferedEntry(dueCandidate.entryId);
      } catch {
        if (retryOnFailure && current()) retry = setTimeout(() => void claim(false), 4_000);
      }
    };
    void claim(true);
    return () => {
      active = false;
      clearTimeout(retry);
    };
  }, [dueCandidate, dueReady, screenIsCurrent]);
  // "Handled means read" (lib/tabs/inbox-reads.ts markTabNoticesSeen), this
  // screen's share of it: with a linked contact's rows on screen, its
  // notices up to the applied rev are handled. `focused` is navigation focus
  // (true between focus and blur) and is NOT visibility — the route stays
  // focused while the app sits behind the lock screen, and pulls run there
  // too — so every mark also asks AppState, and a load or a pull that lands
  // after the user left, or while the app is in the background, marks
  // nothing they never saw. `latestLink` (above) is what load() last found,
  // for the return-to-foreground mark.
  const seen = useCallback((tl: TabLink | null) => {
    // Filtered tallies are not read until the full ledger is visible again.
    if (searchingRef.current) return;
    const appState = AppState.currentState;
    if (appState && latestLinks.current.scope === screenScope.current)
      for (const tab of latestLinks.current.links)
        markTabNoticesSeen(tab, { focused: focused.current, appState });
  }, []);
  useEffect(() => {
    if (!searching) seen(latestLink.current);
  }, [searching, seen]);

  // Person-screen focus is one of the three pull triggers (D13; the others are
  // foreground and the fallback loop). Only HERE — not on every load(): a pull
  // fires onTabApplied, which calls load(), and a sync request in load()
  // would make that a loop.
  const seenBefore = useRef(false);
  const { leave: leaveGone } = tallyActions;
  useFocusEffect(
    useCallback(() => {
      focused.current = true;
      // Seen again: what was deleted then has left, unless it can still be undone.
      if (seenBefore.current) leaveGone();
      seenBefore.current = true;
      reviewEpoch.current++;
      reviewSnapshot.current = null;
      setReviewHighlights(new Map());
      // While this screen shows a shared account, the sync loop keeps it on
      // its 5 s backstop (other links wait for the minute sweep).
      let active = true;
      let stopWatch: (() => void)[] = [];
      const prepared = savedRead.current;
      savedRead.current = null;
      const reuse = prepared?.scope === screenScope.current && prepared.reading === latestRead.current;
      if (reuse) prepared.present?.();
      void (reuse ? prepared.reading : load()).then((tl) => {
        if (!tl && latestLinks.current.links.length === 0) return;
        if (latestLinks.current.scope !== screenScope.current) return;
        // A closed period may still receive final decisions on pending rows.
        for (const tab of latestLinks.current.links) {
          requestTabSync(tab.tab_id);
          if (active) stopWatch.push(watchTab(tab.tab_id));
        }
        // Decision A4: the screen is up with the tab's rows on it, so its
        // notices up to the applied rev are handled — unless the user left
        // (or the app did) while the load was in flight.
        seen(tl);
      });
      // Back in the foreground with this screen still up: the rows are
      // visible again, so what the phone had applied by now is seen. A pull
      // the sync loop kicks at the same moment re-marks through its newer
      // rev via the listener below, once its rows are on screen.
      const app = AppState.addEventListener("change", (state) => {
        // Loads that finish while the app is away are not seen, so they must
        // not move the baseline; the snapshot keeps what was last on screen.
        // On return, reload and compare against it: a decision made while the
        // phone was locked is cued once, and the next live one is not eaten as
        // a fresh baseline (audit #13: both used to pass silently).
        reviewEpoch.current++;
        setReviewHighlights(new Map());
        if (state === "active") {
          seen(latestLink.current);
          void load();
        } else {
          setDueCandidate(null);
          setCheckScope(null);
        }
      });
      return () => {
        active = false;
        stopWatch.forEach((stop) => stop());
        focused.current = false;
        setCheckScope(null);
        setDueCandidate(null);
        setOfferedEntry(null);
        reviewEpoch.current++;
        reviewSnapshot.current = null;
        setReviewHighlights(new Map());
        cancelPing();
        app.remove();
      };
    }, [load, seen, cancelPing, leaveGone]),
  );

  // Live refresh: re-load when a sync applies events for the active vault, so a
  // remote entry/payment for this person appears without navigating away/back.
  useLedgerRefresh(getActiveVaultIdSyncMaybe(), load, pageFocused);

  function deleteSelectedTallies() {
    if (selectionBusyRef.current || !screenIsCurrent() || !selecting) return;
    const chosen = selectedDeletable.flatMap((entry) => places.get(entry.id) ?? []);
    if (!chosen.length) return;
    dismissSearchKeyboard();
    const version = selectionConfirmationVersion.current;
    tallyActions.deleteMany(chosen, selectedEntries.length - chosen.length, {
      valid: () =>
        selectionContext.current.selecting && version === selectionConfirmationVersion.current,
      start: () => {
        selectionBusyRef.current = true;
        setSelectionBusy(true);
      },
      end: (deleted) => {
        selectionBusyRef.current = false;
        setSelectionBusy(false);
        setSelectedEntryIds((before) => new Set([...before].filter((id) => !deleted.has(id))));
        if (deleted.size === selectedEntries.length) setSelectionScope(null);
      },
    });
  }

  // The tab's own refresh channel: upsertTabFromWire fires this after a pull
  // (or this device's optimistic write) committed. Matched on the relationship
  // rather than the tab id so a re-link under a new tab id keeps refreshing.
  const linkRelationshipId = [
    ...new Set(
      currencyPeriods.flatMap((period) =>
        [period.tab, period.financialTab].flatMap((tab) => (tab ? [tab.relationship_id] : [])),
      ),
    ),
  ].join("|");
  // The personal list preference needs read access only. A clerk may add
  // tallies without ever seeing Edit customer or the removal actions on Home.
  const listRelations = useMemo(() => {
    const ids = new Set<string>();
    for (const period of currencyPeriods) {
      for (const tab of [period.tab, period.financialTab, ...period.sourceLinks]) {
        if (!tab || ids.has(tab.relationship_id)) continue;
        if (tab.closed_at != null && tab.unjoined_invitation &&
            !period.entries.some((e) => e.tab?.tab_id === tab.tab_id && e.tab.kind === "entry")) continue;
        ids.add(tab.relationship_id);
      }
    }
    return [...ids];
  }, [currencyPeriods]);
  const listRelation = listRelations[0];
  const hiddenFromList = useSyncExternalStore(subscribeHiddenSharedCustomers, () => {
    if (!activeVaultId || !listRelation) return false;
    const hidden = readHiddenSharedCustomers(activeVaultId);
    return listRelations.some((rel) => hidden.has(rel));
  });
  const changingList = useRef(false);
  useEffect(() => {
    if (!linkRelationshipId) return;
    return onTabApplied((ev) => {
      if (!linkRelationshipId.split("|").includes(ev.relationshipId)) return;
      if (!focused.current) return invalidateSavedRead();
      void load().then((tl) => {
        // A pull that lands while the user is LOOKING at the contact is seen
        // the moment its rows render: mark through the NEW rev (the focus +
        // foreground gate lives in `seen`). Not for a local write — its
        // notice belongs to the other party, and the review verbs mark their
        // own notice in lib/tabs/link.ts.
        if (ev.origin === "pull") seen(tl);
      });
    });
  }, [linkRelationshipId, load, seen, invalidateSavedRead]);

  // ---- Mutual tab flows -------------------------------------------------
  //
  // Every rule (role, currency, already-linked, closed) lives in
  // lib/tabs/link.ts. LinkAccountDialog owns the single-surface invitation flow.
  // BottomSheet waits for its exit before opening that dialog; destructive
  // management actions still have their own explicit confirmations.

  // How this kaata names itself to the other party — the shop's name when
  // there is one, otherwise the shopkeeper's. Also the sender in the invite.
  const myLabel = self?.shop_name || self?.name || "";

  // D11: rotating B's link is the only remedy for a forwarded invite. The
  // new URL is what gets shared next, using the same invitation dialog.
  async function onRegenerate(link: TabLink) {
    if (!screenIsCurrent()) return;
    try {
      await regenerateInviteLink(link);
      if (!screenIsCurrent()) return;
      await load();
      if (screenIsCurrent()) shareInvitation(link);
    } catch (err) {
      console.warn("[person] regenerateInviteLink failed", err);
      toast.push(
        err instanceof TabPermissionError || err instanceof TabClosedError
          ? tabErrorMessage(err)
          : err instanceof TabAuthUnavailableError
            ? t("tab.needsConnection")
            : t("tab.link.failed"),
        "error",
      );
      if (err instanceof TabClosedError) await load();
    }
  }

  function shareInvitation(link: TabLink) {
    setManagementCurrency(link.currency);
    setInviteVisible(true);
  }

  function linkDescription(link: TabLink | null): string {
    if (sharedAccountLinkStatus(link, invitationNow) === "declined") return t("tab.chip.declined");
    if (link?.recording_mode_known === 0) return t("tab.recordingMode.unknown");
    return t("tab.recordingMode.fixed", {
      mode: t(
        link?.recording_mode === "notify_one_way"
          ? "tab.recordingMode.oneWayFixed"
          : link?.recording_mode === "notify"
            ? "tab.recordingMode.notify"
            : "tab.recordingMode.review",
      ),
    });
  }

  /** What can be done with one shared account. */
  function linkActions(link: TabLink | null): SheetAction[] {
    if (!link || !person) return [];
    const status = sharedAccountLinkStatus(link, invitationNow);
    const currencies = linkedCurrencies(link).map(getCurrencyLabel).join(" · ");
    const mine = link.role === "a" && status !== "declined";
    const invitation = canCancelInvitation(link);
    const unlink = invitation ? editText("takeBackInvite") : t("tab.unlink");
    return [
      ...(mine && status !== "expired" && link.invite_url
        ? [
            {
              label: t("tab.share.again"),
              icon: "share-outline" as const,
              onPress: () => shareInvitation(link),
            },
          ]
        : []),
      ...(mine
        ? [
            {
              label: t("tab.regenerate"),
              icon: "refresh-outline" as const,
              step: {
                title: t("tab.regenerate.title"),
                description: `${currencies} · ${t("tab.regenerate.body", { name: person.name })}`,
                actions: [
                  {
                    label: t("tab.regenerate.ok"),
                    icon: "refresh-outline" as const,
                    onPress: () => void onRegenerate(link),
                  },
                ],
              },
            },
          ]
        : []),
      {
        label: unlink,
        icon: invitation ? "lock-closed-outline" : "unlink-outline",
        destructive: !invitation,
        step: {
          title: t(invitation ? "tab.invite.cancel" : "tab.unlink.title", { name: person.name }),
          description: `${currencies} · ${t(unlinkBody(link, invitation))}`,
          actions: [
            {
              label: unlink,
              icon: invitation ? "lock-closed-outline" : "unlink-outline",
              destructive: !invitation,
              onPress: () => askToUnlink(link, invitation, undefined, false),
            },
          ],
        },
      },
    ];
  }

  const unlinkBody = (link: TabLink | null | undefined, invitation: boolean) =>
    invitation
      ? ("tab.invite.cancelBody" as const)
      : link?.group_id
        ? ("tab.group.unlinkBody" as const)
        : ("tab.unlink.body" as const);

  /** `question`: not for the sheet that has asked already, in its own step. */
  function askToUnlink(
    target: TabLink | null,
    invitation: boolean,
    pendingId?: string,
    question = true,
  ) {
    if (
      (!target && (!invitation || !pendingId || unfinishedInvite?.requestId !== pendingId)) ||
      !screenIsCurrent() ||
      !canAmend ||
      selectionBusyRef.current ||
      selectionContext.current.selecting ||
      unlinking.current
    )
      return;
    const request = {
      open: question,
      target,
      pendingId,
      invitation,
      currencies: target ? linkedCurrencies(target).map(getCurrencyLabel).join(" · ") : "",
      scope: flowScope,
    };
    if (question) setUnlinkRequest(request);
    else void onUnlink(request);
  }

  async function onUnlink(request = confirmUnlink ? unlinkRequest : null) {
    if (!request || unlinking.current || !screenIsCurrent() || !canAmend) return;
    const { target, invitation, pendingId } = request;
    if (!target && !pendingId) return;
    // Keep the confirmation over the entry buttons until the private ledger
    // has reloaded. A tally sent during cancellation could reach a closed tab.
    if (!invitation) dismissUnlink();
    unlinking.current = true;
    setCancellingInvite(invitation);
    try {
      let changed = true;
      if (!target) changed = await cancelPendingContactInvitation(id, undefined, pendingId);
      else if (invitation) await cancelContactInvitation(target);
      else await unlinkContact(target);
      if (!screenIsCurrent()) return;
      setManagementCurrency(null);
      await load();
      if (changed && screenIsCurrent()) {
        toast.push(invitation ? editText("inviteTaken") : t("tab.unlinked"), "success");
      }
    } catch (err) {
      if (!screenIsCurrent()) return;
      if (invitation) {
        if (target) requestTabSync(target.tab_id);
        toast.push(
          t(
            err instanceof TabPermissionError
              ? "entry.roleDenied"
              : invitationFailureKey(err instanceof TabApiError ? err.code : undefined),
          ),
          "error",
        );
        if (!target) await load();
      } else toast.push(tabErrorMessage(err), "error");
    } finally {
      unlinking.current = false;
      if (loadMounted.current) {
        if (invitation) dismissUnlink();
        setCancellingInvite(false);
      }
    }
  }

  /** The shared account a tally stands in, read again right before it is changed. */
  async function linkFor(entry: Entry): Promise<TabLink | null> {
    if (!entry.tab || !screenIsCurrent()) return null;
    const period = currencyPeriods.find(
      (period) => period.currency === (entry.currency ?? person?.currency ?? selectedCurrency),
    );
    const target = entry.tab.tab_id
      ? await getTabLink(entry.tab.tab_id, activeVaultId)
      : (period?.financialTab ?? null);
    if (!screenIsCurrent()) return null;
    if (
      !target ||
      target.vault_id !== activeVaultId ||
      target.relationship_id !== entry.relationship_id ||
      target.currency !== (entry.currency ?? person?.currency ?? selectedCurrency)
    )
      throw new TabPermissionError();
    return target;
  }

  /** Scrolls to a tally of this page and opens it, wherever it is folded away. */
  function showTally(tallyId: string) {
    if (!screenIsCurrent() || !entries.some((entry) => entry.id === tallyId)) return;
    if (!historyItems.some((item) => item.kind === "entry" && item.entry.id === tallyId)) {
      setSearchQuery("");
      setDateRange(null);
      setTallyView({ scope: flowScope, filter: DEFAULT_TALLY_LIST_FILTER });
      setHistoryDisclosure({ key: layoutKey, expanded: true });
    }
    setOpened({ scope: flowScope, id: tallyId, key: `${tallyId}:${Date.now()}`, show: true });
  }

  function removalIsCurrent(confirmation: RemovalConfirmation): boolean {
    return (
      screenIsCurrent() &&
      sharedAuthority.current.remove &&
      AppState.currentState === "active" &&
      confirmation.scope === flowScope &&
      confirmation.epoch === filterOwnership.current.epoch &&
      confirmation.identity === removalIdentity.current
    );
  }

  /** Several at once. One alone is asked from its own row. */
  function askRemoval(rows: Entry[]) {
    if (selectionBusyRef.current || !screenIsCurrent()) return;
    const targets: RemovalTarget[] = [];
    for (const row of rows) {
      const entry = removalEntries.current.get(row.id);
      if (!entry || !removalAllowedRef.current(entry)) continue;
      const key = `${flowScope}:${entry.tab!.tab_id}:${entry.id}:${entry.tab!.rev}`;
      const requestId = removalRequests.current.get(key) ?? Crypto.randomUUID();
      removalRequests.current.set(key, requestId);
      targets.push({ entry, requestId, rev: entry.tab!.rev });
    }
    if (!targets.length) return;
    const confirmation = {
      scope: flowScope,
      epoch: filterOwnership.current.epoch,
      identity: removalIdentity.current,
      targets,
    };
    dismissSearchKeyboard();
    setSheetFor(null);
    removalConfirmationRef.current = confirmation;
    setRemovalConfirmation(confirmation);
  }

  async function performRemoval(confirmation: RemovalConfirmation) {
    if (
      selectionBusyRef.current ||
      removalConfirmationRef.current !== confirmation ||
      !removalIsCurrent(confirmation)
    )
      return;
    removalConfirmationRef.current = null;
    setRemovalConfirmation(null);
    selectionBusyRef.current = true;
    setSelectionBusy(true);
    const completed = new Set<string>();
    try {
      for (const target of confirmation.targets) {
        if (!removalIsCurrent(confirmation)) break;
        const fresh = removalEntries.current.get(target.entry.id);
        if (
          !fresh ||
          !removalAllowedRef.current(fresh) ||
          fresh.tab?.tab_id !== target.entry.tab?.tab_id ||
          fresh.tab?.rev !== target.rev
        )
          continue;
        try {
          const link = await linkFor(fresh);
          if (!link || !removalIsCurrent(confirmation)) break;
          const latest = removalEntries.current.get(fresh.id);
          if (!latest || !removalAllowedRef.current(latest) || latest.tab?.rev !== target.rev)
            continue;
          await changeTallyRemoval(link, fresh.id, "request", target.requestId, target.rev);
          removalRequests.current.delete(
            `${confirmation.scope}:${fresh.tab?.tab_id}:${fresh.id}:${target.rev}`,
          );
          completed.add(fresh.id);
        } catch (error) {
          // The request UUID and revision stay, for asking once more.
          console.warn("[person] asking to delete failed", error);
        }
      }
      if (!removalIsCurrent(confirmation)) return;
      setSelectedEntryIds((before) => new Set([...before].filter((id) => !completed.has(id))));
      if (completed.size === confirmation.targets.length) {
        if (selectionContext.current.selecting && completed.size === selectedEntries.length)
          setSelectionScope(null);
        toast.push(t("tab.removal.sent"), "success");
      } else {
        toast.push(
          completed.size
            ? t("tab.removal.partial", {
                count: completed.size,
                total: confirmation.targets.length,
              })
            : t("tab.removal.failed"),
          "error",
        );
      }
      await load();
    } finally {
      selectionBusyRef.current = false;
      if (loadMounted.current) setSelectionBusy(false);
    }
  }

  // Holding a tally shows the same buttons once more, and Select. Nothing is only here.
  const sheetPlace = sheetFor ? places.get(sheetFor.id) : undefined;
  const sheetView = sheetPlace ? viewOf(sheetPlace, rights) : null;
  const sheetActions = [
    ...(sheetPlace && sheetView
      ? sheetView.pills
        ? [{ action: "accept" } as const, { action: "reject" } as const]
        : [sheetView.start, sheetView.end]
      : []
    ).flatMap((button) => {
      if (!button || !sheetPlace) return [];
      const { label, icon, red } = recordBarButton(button, () => {});
      return [
        {
          label,
          icon,
          destructive: red,
          onPress: () => actOnTally(sheetPlace.entry, button),
        },
      ];
    }),
    ...(sheetPlace && selectableIds.has(sheetPlace.entry.id)
      ? [
          {
            label: t("selection.start"),
            icon: "checkmark-circle-outline" as const,
            onPress: () => startSelection(sheetPlace.entry),
          },
        ]
      : []),
  ];

  const [firstBalance] = useState(() => !!first.row && balanceStandsAlone(first.row));
  const changingCurrency = flowHistory != null && flowHistory.scope !== flowScope;
  if (!person || person.id !== id) {
    // Pre-load: ledger placeholders. Post-load null (stale id, person archived remotely
    // via mesh): say so — and in both cases keep a working back button.
    // The old empty <View /> here was a dead end with no escape on iOS.
    return (
      <SafeAreaView style={styles.container} edges={["top"]}>
        <View style={[styles.headerNav, rowDir(isRTL)]}>
          <Pressable
            onPress={() => router.back()}
            hitSlop={8}
            accessibilityRole="button"
            accessibilityLabel={t("common.back")}
            style={({ pressed }) => [styles.iconBtn, pressed && { opacity: 0.5 }]}
          >
            <Ionicons
              name={isRTL ? "chevron-forward" : "chevron-back"}
              size={icon.header}
              color={colors.textEmphasis}
            />
          </Pressable>
        </View>
        {loaded && !changingCurrency ? (
          // Use different copy for a failed read and a missing contact.
          <View style={styles.fillCenter}>
            <Text style={styles.notFoundText}>
              {loadFailed ? t("home.loadFailed") : t("personAdd.personNotFound")}
            </Text>
          </View>
        ) : (
          <LoadingSkeleton variant="ledger" />
        )}
      </SafeAreaView>
    );
  }

  const searchIsCurrent = () => !selectionBusyRef.current && routeIsCurrent();
  const keepNewSearch = () => {
    if (readingSave && activeVaultId)
      searchedAfterSave.current = peekSavedEntry(id, { accountId: customerAccount, vaultId: activeVaultId });
  };
  const mayChange = canAmend || canDelete;
  tallyRowActions.current.actions = {
    open: (entry) => {
      const at = places.get(entry.id);
      if (!at || selectionBusyRef.current || !screenIsCurrent()) return;
      const view = viewOf(at, rights);
      if (view.pills || view.start || view.end || selectableIds.has(entry.id)) setSheetFor(entry);
    },
    select: toggleSelection,
  };
  const actOnNote = (note: TallyNote, action: NoteAction) => {
    if (!screenIsCurrent() || !tallyInteractionEnabled || selecting) return;
    if (action === "edit") tallyNotes.openEditor(note.id);
    else tallyNotes.openDelete(note.id);
  };
  /** A row of one of the folds, where it stands and how high it is. */
  const inFold = (key: string, card: string) => ({
    onLayout: (event: LayoutChangeEvent) => {
      if (!filterIsCurrent()) return;
      const { y, height } = event.nativeEvent.layout;
      entryPositions.current.set(key, { y, height, card });
      showOpened(key);
    },
  });
  /** What every row gets, wherever it stands. A row that is gone keeps what it had. */
  const tallyRow = (entry: Entry) => {
    const at = places.get(entry.id);
    const gone = at ? undefined : goneById.get(entry.id);
    const asks = at && requestOn(entry)?.by === "them";
    return {
      entry,
      facts: at?.facts ?? gone?.facts,
      rights,
      settled: at?.settled,
      account: at?.account ?? stand(entry).account,
      balanceMinor: asks ? (at.balance?.minor ?? null) : undefined,
      deleted: gone?.row,
      notice: at ? tallyActions.noticeFor(entry) : undefined,
      busyAction: tallyActions.busy.get(entry.id),
      onAction: actOnTally,
      onOpened: tallyOpened,
      isScrolling,
      vaultId: activeVaultId,
      selfAccountId: getAccountIdSync(),
      attribution: known?.attribution.get(entry.id),
      showFullNote: searchTerms.length > 0,
    };
  };
  const renderTallyHistory = () => (
    <View
      testID="customer-current-tallies"
      style={[styles.entriesCard, historyItems.length === 0 && { display: "none" }]}
      pointerEvents={historyItems.length === 0 ? "none" : "auto"}
      accessibilityElementsHidden={historyItems.length === 0}
      importantForAccessibility={historyItems.length === 0 ? "no-hide-descendants" : "auto"}
      onLayout={(event) => {
        if (
          tallyRowActions.current.lease !== tallyRowsLease ||
          tallyRowActions.current.visible.size === 0 ||
          !layoutIsCurrent()
        )
          return;
        entriesCardY.current.set(`${flowScope}:current`, event.nativeEvent.layout.y);
        revealTally();
      }}
    >
      {renderedHistory.slice(0, rowLimit).map(({ item, index, hidden }) => {
        if (item.kind === "marker") {
          // The ruled-off line, dated — a khata page's visible mark.
          return (
            <View key={`m-${item.ms}-${index}`} style={[styles.chapterLine, rowDir(isRTL)]}>
              <View style={styles.settleRule} />
              <Text style={styles.chapterLineText}>
                {t(item.settlement ? "tab.settle.history" : "person.history.settledOn", {
                  date: formatSettlementDate(item.ms, getLocale(), calendar),
                  name: item.settlement?.actor_name || t("entry.by.someone"),
                })}
                {item.currency ? ` · ${getCurrencyLabel(item.currency)}` : ""}
              </Text>
              <View style={styles.settleRule} />
            </View>
          );
        }
        if (item.kind === "note") {
          const { note } = item;
          const key = noteKey(tallyNotes.rowKey(note.id));
          return (
            <View
              key={key}
              onLayout={(event) => {
                const { y, height } = event.nativeEvent.layout;
                entryPositions.current.set(key, { y, height, card: `${flowScope}:current` });
                showOpened(key);
              }}
            >
              {index > 0 && historyItems[index - 1].kind !== "marker" ? (
                <View style={styles.divider} />
              ) : null}
              <TallyNoteRow
                note={note}
                canEdit={canAddTallyNote && canRemoveTallyNote}
                canRemove={canRemoveTallyNote}
                busy={tallyNotes.busy}
                working={tallyNotes.working === note.id}
                deleted={tallyNotes.deleted.has(note.id)}
                selecting={selecting}
                onAction={actOnNote}
                onOpened={noteOpened}
                isScrolling={isScrolling}
              />
            </View>
          );
        }
        const entry = item.entry;
        const canSelectEntry = selectableIds.has(entry.id);
        if (!hidden) {
          const allowed = new Set<TallyRowAction>();
          if (mayChange && !selecting) allowed.add("open");
          if (canSelectEntry) allowed.add("select");
          tallyRowActions.current.allowed.set(entry.id, allowed);
        }
        return (
          <View
            collapsable={false}
            key={entry.id}
            testID={`customer-tally-row-${entry.id}`}
            style={hidden ? { display: "none" } : undefined}
            pointerEvents={hidden ? "none" : "auto"}
            accessibilityElementsHidden={hidden}
            importantForAccessibility={hidden ? "no-hide-descendants" : "auto"}
            onLayout={(event) => {
              if (
                hidden ||
                tallyRowActions.current.lease !== tallyRowsLease ||
                !tallyRowActions.current.visible.has(entry.id) ||
                !layoutIsCurrent()
              )
                return;
              const { y, height } = event.nativeEvent.layout;
              entryPositions.current.set(entry.id, { y, height, card: `${flowScope}:current` });
              showOpened(entry.id);
              revealTally();
            }}
          >
            {index > 0 && historyItems[index - 1].kind !== "marker" ? (
              <View style={styles.divider} />
            ) : null}
            {/* A tap opens the tally in its place, with its buttons. While selecting it
                toggles the checkbox. */}
            <EntryRow
              {...tallyRow(entry)}
              onPhotos={openPhotos}
              onLongPress={!hidden && mayChange ? openTallyRow : undefined}
              selecting={hidden || selecting}
              selected={!hidden && selecting && selectedEntryIds.has(entry.id)}
              selectionDisabled={selectionBusy || hidden}
              onToggleSelection={!hidden && canSelectEntry ? selectTallyRow : undefined}
              leftMinor={leftAfter.get(entry.id) ?? goneById.get(entry.id)?.left}
              openRequestKey={!hidden && targetId === entry.id ? targetKey : undefined}
            />
            {!hidden && highlight?.id === entry.id ? (
              <TallyHighlight requestKey={highlight.key} />
            ) : !hidden && reviewHighlights.has(entry.id) ? (
              <TallyHighlight
                requestKey={reviewHighlights.get(entry.id)!.key}
                tone={
                  reviewHighlights.get(entry.id)!.status === "accepted" ? "accepted" : "rejected"
                }
              />
            ) : null}
          </View>
        );
      })}
    </View>
  );
  const confirmationVersion = selectionConfirmationVersion.current;
  const selectionToolbar = (
    <SelectionToolbar
      count={selectedEntries.length}
      total={visibleSelectableEntries.length}
      allSelected={allVisibleSelected}
      financialSummaries={selectionSummaries}
      financialSummary={selectionSummaries.length === 1 ? selectionSummaries[0].summary : undefined}
      busy={selectionBusy}
      onClose={closeSelection}
      onToggleAll={() => {
        if (selectionBusyRef.current || !screenIsCurrent()) return;
        setSelectedEntryIds((before) => {
          const next = new Set(before);
          for (const entry of visibleSelectableEntries) {
            if (allVisibleSelected) next.delete(entry.id);
            else next.add(entry.id);
          }
          return next;
        });
      }}
      actions={[
        ...(selectedDeletable.length > 0 ||
        (selectedEntries.length === 0 &&
          selectableEntries.some(({ id }) => deletable.get(id) === "delete"))
          ? [
              {
                key: "delete",
                label:
                  selectedDeletable.length < selectedEntries.length
                    ? `${editText("delete")} (${selectedDeletable.length})`
                    : editText("delete"),
                icon: "trash-outline" as const,
                destructive: true,
                disabled: selectedDeletable.length === 0,
                onPress: deleteSelectedTallies,
              },
            ]
          : []),
        ...(selectedRemovalEntries.length > 0 || selectableEntries.some(removalAllowed)
          ? [
              {
                key: "request-removal",
                label: t("tab.removal.requestCount", { count: selectedRemovalEntries.length }),
                icon: "trash-outline" as const,
                disabled: selectedRemovalEntries.length === 0,
                onPress: () => askRemoval(selectedRemovalEntries),
              },
            ]
          : []),
      ]}
    />
  );
  const savedBalance = savedCard?.scope === flowScope ? savedCard : null;
  const outstandingBalances = balanceStates.filter(
    (state) => state.unknown || state.row.balance !== 0 ||
      (state.active && !!savedBalance && state.row.currency === savedBalance.currency),
  );
  const combinedZeroBalance = outstandingBalances.length === 0;
  const overallSettled =
    meaningfulBalances.length > 0 && meaningfulBalances.every((state) => state.settled);
  const balanceRows = outstandingBalances.length
    ? outstandingBalances.map((state) => state.row)
    : [meaningfulBalances[0]?.row ?? allBalanceRows[0]];
  const combinedBalances = outstandingBalances.map(({ row, unknown }) => ({
    currency: row.currency ?? selectedCurrency,
    collect: Math.max(0, row.balance),
    pay: Math.max(0, -row.balance),
    pending: unknown,
  }));
  const singleBalanceCurrency = meaningfulBalances.length <= 1;
  const hasCustomerPhone = !!person.phone?.trim();
  const hasTallies = ready ? entries.length > 0 : person.last_entry_at != null;
  const canSendHeaderWhatsApp = hasTallies && sharedAccountStatus !== "joined";
  const showHeaderWhatsApp = canSendHeaderWhatsApp && hasCustomerPhone;
  const whatsAppLabel = t(
    pingStage === "preparing"
      ? "person.ping.preparing"
      : pingStage === "opening"
        ? "person.ping.opening"
        : "person.ping.button",
  );
  const canLink = ready && person.id === id && activeVaultId && !isLimitedVault(activeVaultId) && linkRelation;
  const changeSharedList = async () => {
    if (!activeVaultId || !listRelation || changingList.current || !screenIsCurrent() ||
        !customerAccount || getSessionAccountIdSync() !== customerAccount || isLimitedVault(activeVaultId) ||
        selectionContext.current.selecting) return;
    changingList.current = true;
    try {
      if (hiddenFromList) {
        const hidden = readHiddenSharedCustomers(activeVaultId);
        for (const rel of listRelations) {
          if (!screenIsCurrent()) return;
          if (hidden.has(rel)) await showSharedCustomer(activeVaultId, rel);
        }
      } else await hideSharedCustomer(activeVaultId, listRelation);
      if (!screenIsCurrent()) return;
      const name = bidiIsolate(person.name);
      toast.push(hiddenFromList ? t("peopleRemoved.restoredToast", { name }) : editText("hidden", { name }), "success");
    } catch {
      if (screenIsCurrent()) toast.push(editText("failed"), "error");
    } finally {
      changingList.current = false;
    }
  };
  const openSendSheet = (step: "choose" | "link") => {
    if (!screenIsCurrent() || selectionBusyRef.current || selectionContext.current.selecting ||
        pingBusyRef.current || askLangVisible) return;
    dismissSearchKeyboard();
    if (canLink) setSendSheet(step);
    else if (step === "choose") void sendPing();
  };
  const openWhatsAppReminder = () => openSendSheet("choose");
  // Equal side slots keep the name centered even when WhatsApp adds a second
  // action. Selection keeps only Back, with an equally sized empty end slot.
  const editCustomer = () => {
    if (!screenIsCurrent() || selectionBusyRef.current) return;
    rememberPerson(person);
    router.push({ pathname: "/person/[id]/edit", params: { id: person.id } });
  };
  const recordTally = (type: "payment" | "debt") => {
    // An invitation that is being taken back must not get a tally any more.
    if (unlinking.current || !routeIsCurrent()) return;
    const currency = balanceRows.find((row) => row.currency === cardCurrency.current)?.currency ??
      balanceRows[0]?.currency ?? selectedCurrency;
    router.push({ pathname: "/entry/new", params: { personId: person.id, type, currency } });
  };
  // Before the tallies are read: the balance where nothing will come above it, and the
  // two money buttons where nothing but this person's role decides about them.
  const balanceFirst = !ready && !changingCurrency && firstBalance;
  const showBalances = ready || balanceFirst;
  const showMoneyButtons = canCreate && (ready ? !!writableEntryCurrency : firstBalance);
  const hasShared = personCurrencyRows(person).some((row) => row.shared_for_list ?? row.tab_id);
  const showDock = ready
    ? canCreate || showNoteAction || hasHistory
    : showMoneyButtons || (firstBalance && hasTallies);
  const hintShown =
    hinted &&
    mayChange &&
    !searching &&
    !selecting &&
    // Not where only the other side writes: nothing there can be changed.
    historyItems.some(
      (item) => item.kind === "entry" && places.get(item.entry.id)?.account.writable,
    );
  const offerDueDate =
    dueReady && !!dueCandidate && offeredEntry === dueCandidate.entryId && !selecting;
  const offerMessage =
    pingNudge && !!person.phone && !link && entries.length > 0 && !pinging && !selecting;
  const headerSideWidth = selecting ? 40 : showHeaderWhatsApp ? TOUCH_MIN * 2 + 10 : TOUCH_MIN;
  return (
    <SafeAreaView style={styles.container} edges={["top"]}>
      <View style={{ flex: 1 }}>
        <View testID="customer-header" style={[styles.headerNav, rowDir(isRTL)]}>
          <View
            testID="customer-header-back"
            style={[styles.headerSide, rowDir(isRTL), { width: headerSideWidth }]}
          >
            <Pressable
              onPress={() => (selecting ? closeSelection() : router.back())}
              hitSlop={8}
              accessibilityRole="button"
              accessibilityLabel={t("common.back")}
              style={({ pressed }) => [styles.iconBtn, pressed && { opacity: 0.5 }]}
            >
              <Ionicons
                name={isRTL ? "chevron-forward" : "chevron-back"}
                size={icon.header}
                color={colors.textEmphasis}
              />
            </Pressable>
          </View>
          <View testID="customer-header-identity" style={styles.headerIdentity}>
            <View style={[styles.headerTitleRow, rowDir(isRTL)]}>
              <Text
                testID="customer-header-name"
                accessibilityRole="header"
                style={styles.headerName}
                numberOfLines={largeText ? 2 : 1}
                ellipsizeMode="tail"
              >
                {person.name}
              </Text>
              {sharedAccountStatus === "joined" ? (
                <SharedAccountBadge
                  size={16}
                  name={person.name}
                  fontSize={typography.title.fontSize}
                />
              ) : null}
            </View>
          </View>
          <View
            testID="customer-header-actions"
            collapsable={false}
            style={[
              styles.headerSide,
              styles.headerActions,
              rowDir(isRTL),
              { width: headerSideWidth },
            ]}
          >
            {!selecting && showHeaderWhatsApp ? (
              <Pressable
                testID="whatsapp-reminder"
                onPress={openWhatsAppReminder}
                disabled={waiting || pinging}
                accessibilityRole="button"
                accessibilityLabel={whatsAppLabel}
                accessibilityHint={t("person.ping.hint", { name: person.name })}
                accessibilityState={{ disabled: waiting || pinging, busy: pinging }}
                style={({ pressed }) => [styles.headerShare, pressed && { opacity: 0.5 }]}
              >
                {pinging ? (
                  <LoadingIndicator size="small" color={primary.color} />
                ) : (
                  <Ionicons name="logo-whatsapp" size={icon.header} color={primary.color} />
                )}
              </Pressable>
            ) : null}
            {!selecting ? (
              <OverflowMenu
                actions={[
                  ...(canCheckBalances
                    ? [
                        {
                          label: balanceCheckCopy(locale).title,
                          icon: "calculator-outline" as const,
                          disabled: waiting,
                          onPress: () => {
                            if (
                              !screenIsCurrent() ||
                              !activeVaultId ||
                              !tallyInteraction.current.enabled ||
                              isLimitedVault(activeVaultId) ||
                              selectionBusyRef.current ||
                              selectionContext.current.selecting
                            )
                              return;
                            dismissSearchKeyboard();
                            setCheckScope(flowScope);
                          },
                        },
                      ]
                    : []),
                  ...(selectableEntries.length > 0
                    ? [
                        {
                          label: t("selection.start"),
                          icon: "checkmark-circle-outline" as const,
                          disabled: waiting,
                          onPress: () => startSelection(),
                        },
                      ]
                    : []),
                  ...(ready && roleResolved && activeVaultId && listRelation &&
                    !isLimitedVault(activeVaultId) && customerAccount && getSessionAccountIdSync() === customerAccount
                    ? [{
                        label: editText(hiddenFromList ? "bringBack" : "hide"),
                        icon: hiddenFromList ? "eye-outline" as const : "eye-off-outline" as const,
                        disabled: waiting,
                        onPress: changeSharedList,
                      }]
                    : []),
                  ...(canEditPerson
                    ? [
                        {
                          label: t("person.sheet.edit"),
                          icon: "create-outline" as const,
                          disabled: waiting,
                          onPress: editCustomer,
                        },
                      ]
                    : []),
                  ...(canAmend
                    ? [
                        {
                          label:
                            openGroupLink || legacyLinkedPeriods.length > 0
                              ? t("tab.join.title")
                              : t("tab.link.title"),
                          icon: "link-outline" as const,
                          disabled: waiting,
                          onPress: () => {
                            if (!screenIsCurrent() || !canAmend || selectionBusyRef.current) return;
                            if (openGroupLink) {
                              setManagementCurrency(openGroupLink.currency);
                              setLinkedSheetVisible(true);
                            } else if (legacyLinkedPeriods.length > 1) {
                              // The sheet asks for the currency first.
                              setManagementCurrency(null);
                              setLinkedSheetVisible(true);
                            } else if (legacyLinkedPeriods.length === 1) {
                              setManagementCurrency(legacyLinkedPeriods[0].currency);
                              setLinkedSheetVisible(true);
                            } else {
                              setManagementCurrency(null);
                              setInviteVisible(true);
                            }
                          },
                        },
                      ]
                    : []),
                  ...(canManageGroups
                    ? [
                        {
                          label: t("groups.personAction"),
                          icon: "pricetags-outline" as const,
                          onPress: () =>
                            router.push({
                              pathname: "/person/[id]/group",
                              params: { id: person.id, vaultId: activeVaultId ?? "" },
                            }),
                        },
                      ]
                    : []),
                  ...(canManageCredit
                    ? [
                        {
                          label: t("credit.title"),
                          icon: "speedometer-outline" as const,
                          onPress: () =>
                            router.push({
                              pathname: "/person/[id]/credit-limit",
                              params: { id: person.id, vaultId: activeVaultId ?? "" },
                            }),
                        },
                      ]
                    : []),
                  ...(canCreate && !isShared && !openGroupLink
                    ? [{
                        label: transferCopy[locale].convert,
                        icon: "swap-horizontal-outline" as const,
                        disabled: waiting,
                        onPress: () => {
                          if (!screenIsCurrent() || selectionBusyRef.current) return;
                          dismissSearchKeyboard();
                          router.push({
                            pathname: "/transfer",
                            params: { convert: person.id, returnTo: person.id, currency: selectedCurrency },
                          });
                        },
                      }]
                    : []),
                  {
                    label: t("notificationSettings.contact.title"),
                    icon: "notifications-outline",
                    onPress: () => {
                      if (!routeIsCurrent()) return;
                      dismissSearchKeyboard();
                      router.push({
                        pathname: "/notification-settings",
                        params: { personId: person.id, vaultId: activeVaultId ?? "" },
                      });
                    },
                  },
                  {
                    label: t("reminders.title"),
                    icon: "alarm-outline",
                    disabled: waiting,
                    onPress: () => {
                      if (
                        !screenIsCurrent() ||
                        selectionBusyRef.current ||
                        selectionContext.current.selecting
                      )
                        return;
                      dismissSearchKeyboard();
                      router.push({
                        pathname: "/person/[id]/reminders",
                        params: { id: person.id, vaultId: activeVaultId ?? "" },
                      });
                    },
                  },
                  ...(canCreate ? [{
                    label: recurringCopy[getLocale()].title,
                    icon: "repeat-outline" as const,
                    onPress: () => {
                      if (!routeIsCurrent() || selectionBusyRef.current || selectionContext.current.selecting) return;
                      dismissSearchKeyboard();
                      router.push({ pathname: "/recurring", params: { kind: "tally", personId: person.id } });
                    },
                  }] : []),
                  ...(canSendHeaderWhatsApp && !hasCustomerPhone
                    ? [
                        {
                          label: whatsAppLabel,
                          icon: "logo-whatsapp" as const,
                          disabled: waiting || pinging || askLangVisible,
                          onPress: openWhatsAppReminder,
                        },
                      ]
                    : []),
                  ...(canLink ? [{
                    label: liveLinkCopy[getLocale()].name,
                    icon: "sync-outline" as const,
                    disabled: waiting || pinging || askLangVisible,
                    onPress: () => openSendSheet("link"),
                  }] : []),
                  {
                    label: t("personEdit.export"),
                    icon: "document-text-outline",
                    disabled: waiting || exporting,
                    onPress: () => {
                      if (screenIsCurrent()) setExportSheetVisible(true);
                    },
                  },
                ]}
              />
            ) : null}
          </View>
        </View>
        {/* One person's tallies are bounded, so render them as ONE bordered card
          (ScrollView + map), exactly like the home people list. The old
          FlatList + per-row cardRowFirst/cardRowLast emulation caused the
          blank-row bug: adding a 2nd entry shifted the old row from index 0 to
          1, flipping its style, and Android painted it blank until a remount
          ("the old one shows blank text after the second one is added, fixed
          by going back and returning"). A single uniform card has no per-row
          style flip, so it can't happen. */}
        <SearchKeyboardFrame style={{ flex: 1 }} avoidAndroidKeyboard>
          {/* The shared frame also handles Android hosts that overlay the IME
            instead of resizing the viewport. */}
          <View
            testID="customer-ledger"
            collapsable={false}
            style={{ flex: 1 }}
          >
            {selecting ? (
              <View
                testID="customer-selection-controls"
                style={styles.selectionTop}
                pointerEvents="box-none"
                onLayout={(event) => {
                  if (
                    !screenIsCurrent() ||
                    !selectionContext.current.selecting ||
                    selectionContext.current.scope !== flowScope ||
                    confirmationVersion !== selectionConfirmationVersion.current
                  )
                    return;
                  const { height } = event.nativeEvent.layout;
                  if (!Number.isFinite(height) || height <= 0) return;
                  const previous = selectionMeasurementRef.current;
                  if (previous.scope === flowScope && previous.height === height) return;
                  const measured = { scope: flowScope, height };
                  selectionMeasurementRef.current = measured;
                  setSelectionMeasurement(measured);
                }}
              >
                {selectionToolbar}
              </View>
            ) : null}
            <GestureDetector gesture={nativeTallyScroll}>
              <ScrollView
                directionalLockEnabled
                ref={scrollRef}
                onLayout={(event) => {
                  viewport.current.height = event.nativeEvent.layout.height;
                  revealTally();
                }}
                onScrollBeginDrag={() => {
                  // Respect a drag during the read or before the new row's first layout.
                  const pending = activeVaultId &&
                    peekSavedEntry(id, { accountId: customerAccount, vaultId: activeVaultId });
                  if (pending) draggedAfterSave.current = pending;
                  else if (target?.show === false) draggedAfterSave.current = target.id;
                }}
                onScroll={(event) => {
                  lastScroll.current = Date.now();
                  viewport.current.offset = event.nativeEvent.contentOffset.y;
                }}
                scrollEventThrottle={16}
                onContentSizeChange={revealTally}
                showsVerticalScrollIndicator={false}
                keyboardDismissMode={Platform.OS === "ios" ? "interactive" : "on-drag"}
                keyboardShouldPersistTaps="handled"
                automaticallyAdjustKeyboardInsets={false}
                contentContainerStyle={{
                  flexGrow: 1,
                  paddingTop: selecting
                    ? (selectionMeasurement.scope === flowScope ? selectionMeasurement.height : 0) +
                      12
                    : 0,
                }}
              >
                <View
                  testID="customer-ledger-content"
                  collapsable={false}
                  pointerEvents={waiting ? "none" : "auto"}
                  accessibilityElementsHidden={waiting}
                  importantForAccessibility={waiting ? "no-hide-descendants" : "auto"}
                >
                  <View style={styles.info}>
                    {!selecting ? (
                      <CustomerLine
                        phone={person.phone}
                        number={person.customer_number}
                        groups={personGroupNames}
                        shared={hasShared}
                        onEdit={canEditPerson ? editCustomer : undefined}
                      />
                    ) : null}
                    {visibleCustomerNote?.note?.trim() && !selecting ? (
                      <CustomerNoteCard
                        key={customerNoteKey}
                        scopeKey={flowScope}
                        details={visibleCustomerNote}
                        isCurrent={screenIsCurrent}
                        loadMoreHistory={loadMoreCustomerNoteHistory}
                        onEdit={canEditPerson ? editCustomer : undefined}
                      />
                    ) : null}
                    {ready && showInvitationStatus ? (
                      <View testID="customer-metadata" style={styles.metadata}>
                          <View style={styles.inviteCard}>
                            <View style={[styles.inviteStatus, rowDir(isRTL)]}>
                              <Ionicons
                                name={inviteStatus === "waiting" ? "time-outline" : "mail-outline"}
                                size={18}
                                color={colors.textSubtle}
                                accessible={false}
                              />
                              <Text
                                testID={`customer-link-${inviteStatus}`}
                                style={[styles.linkWaiting, textDir(isRTL)]}
                              >
                                {t(
                                  inviteStatus === "unfinished"
                                    ? "tab.invite.unfinished"
                                    : inviteStatus === "declined"
                                      ? "tab.chip.declined"
                                      : inviteStatus === "expired"
                                        ? "tab.chip.expired"
                                        : "tab.chip.waiting",
                                )}
                              </Text>
                            </View>
                            {(pendingInvite || unfinishedInvite) && canAmend && !selecting ? (
                              <View style={[styles.inviteActions, rowDir(isRTL)]}>
                                {pendingInvite && inviteStatus !== "declined" ? (
                                  <Pressable
                                    testID="customer-manage-invitation"
                                    accessibilityRole="button"
                                    disabled={cancellingInvite}
                                    onPress={() => {
                                      if (
                                        !screenIsCurrent() ||
                                        selectionBusyRef.current ||
                                        selectionContext.current.selecting
                                      )
                                        return;
                                      setManagementCurrency(pendingInvite.currency);
                                      setLinkedSheetVisible(true);
                                    }}
                                    style={({ pressed }) => [
                                      styles.inviteAction,
                                      (pressed || cancellingInvite) && { opacity: 0.5 },
                                    ]}
                                  >
                                    <Text style={[styles.inviteActionLabel, textDir(isRTL)]}>
                                      {t("tab.invite.manage")}
                                    </Text>
                                  </Pressable>
                                ) : null}
                                <Pressable
                                  testID="customer-keep-private"
                                  accessibilityRole="button"
                                  disabled={cancellingInvite}
                                  onPress={() =>
                                    askToUnlink(
                                      pendingInvite ?? null,
                                      true,
                                      unfinishedInvite?.requestId,
                                    )
                                  }
                                  style={({ pressed }) => [
                                    styles.inviteAction,
                                    rowDir(isRTL),
                                    (pressed || cancellingInvite) && { opacity: 0.5 },
                                  ]}
                                >
                                  <Ionicons
                                    name="lock-closed-outline"
                                    size={15}
                                    color={colors.textEmphasis}
                                    accessible={false}
                                  />
                                  <Text style={[styles.inviteActionLabel, textDir(isRTL)]}>
                                    {editText("takeBackInvite")}
                                    {pendingInvite &&
                                    !pendingInvite.group_id &&
                                    legacyLinkedPeriods.length > 1
                                      ? " · " + getCurrencyLabel(pendingInvite.currency)
                                      : ""}
                                  </Text>
                                </Pressable>
                              </View>
                            ) : null}
                          </View>
                      </View>
                    ) : null}
                    {/* Unlinking preserves shared history and pending reviews; tallies written
                    after it are private and carry no review state, which made
                    them look like accepted shared ones (audit #6). */}
                    {ready && ((tabHistory?.closed_at != null &&
                      !(
                        tabHistory.role === "a" &&
                        tabHistory.unjoined_invitation === 1 &&
                        tabHistory.other_joined_at == null &&
                        !entries.some(
                          (entry) =>
                            entry.tab?.tab_id === tabHistory.tab_id && entry.tab.kind !== "opening",
                        )
                      )) ||
                    person.tab_close_pending === 1) ? (
                      <Text style={[styles.groups, textDir(isRTL)]}>
                        {person.tab_close_pending === 1
                          ? t("tab.unlink.pending")
                          : t("tab.closedNote", { date: formatDate(tabHistory!.closed_at!) })}
                      </Text>
                    ) : null}
                    {showBalances ? (
                    <View
                      collapsable={false}
                      testID="customer-balances"
                      accessible={false}
                      style={selecting ? styles.hiddenBalances : undefined}
                      pointerEvents={selecting ? "none" : "auto"}
                      accessibilityElementsHidden={selecting}
                      importantForAccessibility={selecting ? "no-hide-descendants" : "auto"}
                    >
                      <View style={{ height: 16 }} />
                      <CustomerBalanceCarousel
                        key={JSON.stringify([getAccountIdSync(), activeVaultId, person.id])}
                        saved={savedBalance ?? undefined}
                        onCurrency={(code) => { cardCurrency.current = code; }}
                        currencies={balanceRows.map((row) => row.currency ?? selectedCurrency)}
                        lines={combinedBalances.map(currencyLine)}
                        active={
                          !savedBalance &&
                          !comparing &&
                          !compactDock &&
                          !selecting &&
                          !dateSheetVisible &&
                          !sheetFor &&
                          !askLangVisible &&
                          !exportSheetVisible &&
                          !sendSheet &&
                          !inviteVisible &&
                          !linkedSheetVisible &&
                          !confirmUnlink &&
                          !confirmSettle &&
                          !showSettledListPrompt &&
                          !tallyActions.asking &&
                          !signingIn
                        }
                      >
                        {(onInteract) =>
                          balanceRows.map((balancePerson, balanceIndex) => {
                            const code = balancePerson.currency ?? selectedCurrency;
                            const person = balancePerson;
                            const period = currencyPeriods.find(
                              (period) => period.currency === code,
                            );
                            const tabHistory = period?.tab;
                            const financialTabHistory = period?.financialTab;
                            const link = tabHistory?.closed_at == null ? tabHistory : null;
                            const linkStatus = sharedAccountLinkStatus(link, invitationNow);
                            const showLinkStatus =
                              linkStatus === "waiting" ||
                              linkStatus === "declined" ||
                              linkStatus === "expired";
                            const abs = Math.abs(person.balance);
                            const chipLabel =
                              person.balance > 0
                                ? t("person.balance.theyOwe")
                                : person.balance < 0
                                  ? t("person.balance.youOwe")
                                  : null;
                            const chipVariant =
                              person.balance > 0
                                ? ("collect" as const)
                                : person.balance < 0
                                  ? ("pay" as const)
                                  : null;
                            const balanceColor =
                              moneyPaper[
                                person.balance > 0
                                  ? "collect"
                                  : person.balance < 0
                                    ? "pay"
                                    : "neutral"
                              ].ink;
                            const balanceState = balanceStateOf(person);
                            const balanceSettled = combinedZeroBalance
                              ? overallSettled
                              : balanceState.settled;
                            const hasBalanceActivity = combinedZeroBalance
                              ? meaningfulBalances.length > 0
                              : balanceState.active;
                            const hasBalanceStatus =
                              (!balanceState.unknown && (chipLabel || hasBalanceActivity)) ||
                              showLinkStatus;
                            const flowRows = combinedZeroBalance
                              ? meaningfulBalances
                                  .map((state) => state.row)
                                  .filter((row) => {
                                    const summary = flowSummaries?.get(
                                      row.currency ?? selectedCurrency,
                                    );
                                    return (
                                      !!summary &&
                                      (summary.gave.count > 0 ||
                                        summary.received.count > 0 ||
                                        !!summary.carryover)
                                    );
                                  })
                              : [person];
                            return (
                              <BalanceCard
                                key={code}
                                name={code}
                                tone={balanceState.unknown ? "neutral" : (chipVariant ?? "neutral")}
                              >
                                <View style={styles.balanceSide}>
                                  <BalanceHeadline
                                    amountsPending={amountsPending}
                                    ids={{
                                      amount: `customer-balance-amount-${code}`,
                                      value: `customer-balance-value-${code}`,
                                      unit: `customer-balance-${singleBalanceCurrency ? "symbol" : "currency"}-${code}`,
                                      status: `customer-balance-status-${code}`,
                                    }}
                                    largeText={largeText}
                                    isRTL={isRTL}
                                    color={balanceState.unknown ? colors.textMuted : balanceColor}
                                    accessibilityLabel={
                                      balanceSettled
                                        ? t("person.balance.settled")
                                        : combinedZeroBalance
                                          ? formatAmount(0)
                                          : balanceState.unknown
                                            ? `${getCurrencyLabel(code)} ${t("tab.notDownloaded")}`
                                            : `${formatAmount(abs)} ${getCurrencyLabel(code)}`
                                    }
                                    value={
                                      balanceSettled ? (
                                        <Ionicons
                                          testID="customer-balance-settled-check"
                                          name="checkmark"
                                          size={36}
                                          color={colors.textSubtle}
                                          accessible={false}
                                        />
                                      ) : balanceState.unknown ? (
                                        "…"
                                      ) : (
                                        formatAmount(abs)
                                      )
                                    }
                                    symbol={singleBalanceCurrency}
                                    unit={
                                      combinedZeroBalance
                                        ? undefined
                                        : singleBalanceCurrency
                                          ? getCurrencySymbol(code)
                                          : getCurrencyLabel(code)
                                    }
                                  >
                                    {hasBalanceStatus ? (
                                      <>
                                        {balanceState.unknown ? null : chipLabel && chipVariant ? (
                                          <Chip label={chipLabel} variant={chipVariant} />
                                        ) : balanceSettled ? (
                                          // "SETTLED" only when the user actually drew the line and it
                                          // covers everything.
                                          <Chip
                                            label={t("person.balance.settled")}
                                            variant="neutral"
                                          />
                                        ) : hasBalanceActivity ? (
                                          // A tally that merely SUMS to zero (or whose chapter no longer
                                          // adds up after a sync) is not a settled account — say so
                                          // rather than leaving the chip slot blank while every other
                                          // state labels itself. Hollow pill: true, but not an
                                          // achievement. The settle-row invitation sits below.
                                          // Contacts with no entries at all keep an empty slot — there
                                          // is no tally yet to have a state.
                                          <Chip
                                            label={t("person.balance.notSettled")}
                                            variant="outline"
                                          />
                                        ) : null}
                                        {showLinkStatus ? (
                                          // Once linked, the name badge is enough; no duplicate chip.
                                          <Pressable
                                            onPress={
                                              canAmend
                                                ? () => {
                                                    setManagementCurrency(code);
                                                    setLinkedSheetVisible(true);
                                                  }
                                                : undefined
                                            }
                                            disabled={!canAmend}
                                            accessibilityRole={canAmend ? "button" : "text"}
                                            style={({ pressed }) => [
                                              styles.readOnlyChip,
                                              pressed && { opacity: 0.5 },
                                            ]}
                                          >
                                            <Ionicons
                                              name="link-outline"
                                              size={14}
                                              color={colors.textSubtle}
                                            />
                                            <Text
                                              style={styles.readOnlyChipText}
                                              numberOfLines={largeText ? undefined : 1}
                                            >
                                              {t(
                                                linkStatus === "declined"
                                                  ? "tab.chip.declined"
                                                  : linkStatus === "expired"
                                                    ? "tab.chip.expired"
                                                    : "tab.chip.waiting",
                                              )}
                                            </Text>
                                          </Pressable>
                                        ) : null}
                                      </>
                                    ) : null}
                                  </BalanceHeadline>
                                  {/* A discovered shared account that has not been pulled yet
                        has no known balance; the pull is already queued. */}
                                  {person.tab_unsynced === 1 ? (
                                    <Text style={[styles.unsyncedNote, textDir(isRTL)]}>
                                      {t("tab.notDownloaded")}
                                    </Text>
                                  ) : null}
                                  {(!combinedZeroBalance ||
                                    (person.tab_confirmed_balance ?? 0) !== 0) &&
                                  financialTabHistory &&
                                  person.tab_unsynced !== 1 ? (
                                    <Text style={[styles.unsyncedNote, textDir(isRTL)]}>
                                      {financialTabHistory.recording_mode_known === 0
                                        ? t("tab.recordingMode.unknown")
                                        : t(
                                            isNotificationOnlyMode(
                                              financialTabHistory.recording_mode,
                                            )
                                              ? "tab.balance.recorded"
                                              : "tab.balance.confirmed",
                                            {
                                              amount: signedSharedAmount(
                                                isNotificationOnlyMode(
                                                  financialTabHistory.recording_mode,
                                                )
                                                  ? person.balance
                                                  : (person.tab_confirmed_balance ?? 0),
                                              ),
                                              currency: getCurrencyLabel(code),
                                            },
                                          )}
                                    </Text>
                                  ) : null}
                                  {balanceIndex === 0
                                    ? balanceStates
                                        .filter((state) => state.unresolved && !state.unknown)
                                        .map(({ row }) => {
                                          const pendingCode = row.currency ?? selectedCurrency;
                                          return (
                                            <Text
                                              key={pendingCode}
                                              testID={`customer-balance-pending-${pendingCode}`}
                                              style={[styles.unsyncedNote, textDir(isRTL)]}
                                            >
                                              {`${getCurrencyLabel(pendingCode)} · `}
                                              {row.tab_close_pending === 1
                                                ? t("tab.unlink.pending")
                                                : (row.tab_pending_count ?? 0) > 0
                                                  ? t("tab.balance.pending", {
                                                      count: row.tab_pending_count ?? 0,
                                                      amount: signedSharedAmount(
                                                        row.tab_pending_balance ?? 0,
                                                      ),
                                                      currency: getCurrencyLabel(pendingCode),
                                                    })
                                                  : t("tab.settle.pending")}
                                            </Text>
                                          );
                                        })
                                    : null}
                                  <CreditStatusBadge
                                    personId={person.id}
                                    vaultId={activeVaultId}
                                    currency={code}
                                  />
                                </View>
                                {flowRows.map((flowPerson) => {
                                  const flowCode = flowPerson.currency ?? selectedCurrency;
                                  return (
                                    // Its height from the first frame, its amounts with the tallies.
                                    <View collapsable={false} key={flowCode} style={!ready && styles.unread}>
                                      {flowRows.length > 1 ? (
                                        <Text style={styles.balanceFlowCurrency}>
                                          {getCurrencyLabel(flowCode)}
                                        </Text>
                                      ) : null}
                                      <TallyFlowSummary
                                        amountsPending={amountsPending}
                                        summary={
                                          flowSummaries?.get(flowCode) ?? summarizeTallyFlows([])
                                        }
                                        currency={flowCode}
                                        isRTL={isRTL}
                                        variant="footer"
                                        filter={
                                          tallyFilter.currencies.length &&
                                          !tallyFilter.currencies.includes(flowCode)
                                            ? "all"
                                            : tallyFilter.direction
                                        }
                                        onDirectionChange={(direction) => {
                                          changeTallyCardDirection(direction, flowCode, onInteract);
                                        }}
                                        interactionEnabled={tallyDirectionEnabled}
                                      />
                                    </View>
                                  );
                                })}
                              </BalanceCard>
                            );
                          })
                        }
                      </CustomerBalanceCarousel>
                      <CombinedTotal balances={combinedBalances} inset={false} />
                    </View>
                    ) : null}
                    {link &&
                    joinedForReminders(link) &&
                    ready &&
                    !selecting &&
                    !(dueReady && offeredEntry === dueCandidate?.entryId) ? (
                      <SharedDueSetupNudge
                        key={`${flowScope}:${link.tab_id}:${sharedSettlements.at(-1)?.through_seq ?? 0}`}
                        link={link}
                        personId={person.id}
                      />
                    ) : null}
                  </View>
                </View>

                {!ready ? (
                  loadFailed ? (
                    <Text style={[styles.notFoundText, styles.unreadText, textDir(isRTL)]}>
                      {t("home.loadFailed")}
                    </Text>
                  ) : (
                    <LoadingSkeleton variant={showBalances ? "list" : "ledger"} />
                  )
                ) : (
                <HomeBalanceFilterSwipe
                  key={layoutKey}
                  testID="customer-tally-content"
                  blocked={waiting}
                  enabled={!waiting && tallyDirectionEnabled && !compactDock}
                  contextKey={JSON.stringify([
                    filterIntent,
                    filterEpoch,
                    searchQuery,
                    dateRange,
                    tallyCurrencyCodes,
                  ])}
                  currencyKey={JSON.stringify(tallyFilter.currencies)}
                  direction={
                    tallyFilter.direction === "received"
                      ? "collect"
                      : tallyFilter.direction === "gave"
                        ? "pay"
                        : "all"
                  }
                  onDirectionChange={changeTallySwipeDirection}
                  nativeGesture={nativeTallyScroll}
                  style={{ paddingBottom: actionsHeight + 24 }}
                  onLayout={(event) => {
                    if (!layoutIsCurrent()) return;
                    const y = event.nativeEvent.layout.y;
                    if (!Number.isFinite(y) || y < 0) return;
                    tallyContentY.current = y;
                    revealTally();
                  }}
                >
                  {searching || tallyFiltersActive ? (
                    <View testID="customer-tally-filter-chips" style={styles.tallyFilterChips}>
                      {searching || tallyFiltersApplied ? (
                        <View
                          testID="customer-tally-filter-heading"
                          style={[styles.tallyFilterHeading, rowDir(isRTL)]}
                        >
                          {tallyFiltersApplied ? (
                            <Pressable
                              accessibilityRole="button"
                              onPress={clearTallyFilters}
                              style={styles.tallyFilterClearButton}
                            >
                              <Text style={[styles.tallyFilterClear, textDir(isRTL)]}>
                                {t("search.clearAll")}
                              </Text>
                            </Pressable>
                          ) : null}
                          {searching ? (
                            <Text
                              style={[
                                styles.searchSummary,
                                styles.tallyFilterCount,
                                textDir(isRTL),
                                { textAlign: isRTL ? "left" : "right" },
                              ]}
                              accessibilityLiveRegion="polite"
                              accessibilityHint={t("person.search.balanceHint")}
                            >
                              {t(
                                searchResultCount === 1
                                  ? "person.search.result"
                                  : "person.search.results",
                                { count: searchResultCount },
                              )}
                            </Text>
                          ) : null}
                        </View>
                      ) : null}
                      {tallyFiltersActive ? (
                        <View style={[styles.tallyFilterChipRow, rowDir(isRTL)]}>
                          {tallyFilter.direction !== "all" ? (
                            <Pressable
                              accessibilityRole="button"
                              onPress={() =>
                                changeTallyFilter({ ...tallyFilterRef.current, direction: "all" })
                              }
                              style={[styles.tallyFilterChip, rowDir(isRTL)]}
                            >
                              <Text
                                style={[
                                  styles.searchSummary,
                                  styles.tallyFilterChipLabel,
                                  textDir(isRTL),
                                ]}
                              >
                                {t(
                                  tallyFilter.direction === "received"
                                    ? "person.filters.received"
                                    : "person.filters.gave",
                                )}
                              </Text>
                              <Ionicons name="close" size={14} color={colors.textSubtle} />
                            </Pressable>
                          ) : null}
                          {tallyFilter.currencies.map((code) => (
                            <Pressable
                              key={code}
                              accessibilityRole="button"
                              accessibilityLabel={`${getCurrencyLabel(code)}, ${t("customers.currencyFilter.clear")}`}
                              onPress={() =>
                                changeTallyFilter({
                                  ...tallyFilterRef.current,
                                  currencies: tallyFilterRef.current.currencies.filter(
                                    (value) => value !== code,
                                  ),
                                })
                              }
                              style={styles.tallyFilterChip}
                            >
                              <Text style={[styles.searchSummary, styles.tallyFilterChipLabel]}>
                                {getCurrencyLabel(code)}
                              </Text>
                              <Ionicons name="close" size={14} color={colors.textSubtle} />
                            </Pressable>
                          ))}
                          {dateRange ? (
                            <Pressable
                              testID="customer-tally-date-chip"
                              accessibilityRole="button"
                              accessibilityLabel={t("person.date.active", {
                                range: dateRangeLabel,
                              })}
                              accessibilityHint={t("person.date.clear")}
                              onPress={() => {
                                if (searchIsCurrent()) setDateRange(null);
                              }}
                              style={[styles.tallyFilterChip, rowDir(isRTL)]}
                            >
                              <Text
                                numberOfLines={2}
                                style={[
                                  styles.searchSummary,
                                  styles.tallyFilterChipLabel,
                                  textDir(isRTL),
                                ]}
                              >
                                {dateRangeLabel}
                              </Text>
                              <Ionicons name="close" size={14} color={colors.textSubtle} />
                            </Pressable>
                          ) : null}
                          {tallyFilter.sort !== "recent" ? (
                            <Pressable
                              accessibilityRole="button"
                              onPress={() =>
                                changeTallyFilter({ ...tallyFilterRef.current, sort: "recent" })
                              }
                              style={[styles.tallyFilterChip, rowDir(isRTL)]}
                            >
                              <Text
                                style={[
                                  styles.searchSummary,
                                  styles.tallyFilterChipLabel,
                                  textDir(isRTL),
                                ]}
                              >
                                {t(
                                  tallyFilter.sort === "date_asc"
                                    ? "person.filters.oldest"
                                    : tallyFilter.sort === "amount_asc"
                                      ? "customers.sort.amount_asc"
                                      : "customers.sort.amount_desc",
                                )}
                              </Text>
                              <Ionicons name="close" size={14} color={colors.textSubtle} />
                            </Pressable>
                          ) : null}
                        </View>
                      ) : null}
                    </View>
                  ) : null}
                  {/* Settle-up affordance — deliberately NOT a button. A ruled line,
            the same mark a paper khata gets when an account is closed. It
            only exists in the exact moment it means something: balance is
            zero AND the current chapter has entries. Tapping it draws the
            line for real. */}
                  {canSettle && !searching && !selecting
                    ? settleablePeriods.map((period) => (
                        <Pressable
                          key={period.currency}
                          onPress={() => {
                            if (!screenIsCurrent()) return;
                            setSettleCurrency(period.currency);
                            setConfirmSettle(true);
                          }}
                          accessibilityRole="button"
                          accessibilityLabel={
                            currencyPeriods.length > 1
                              ? `${t("person.settle.row")} · ${getCurrencyLabel(period.currency)}`
                              : t("person.settle.row")
                          }
                          style={({ pressed }) => [
                            styles.settleRow,
                            rowDir(isRTL),
                            pressed && { opacity: 0.5 },
                          ]}
                        >
                          <View style={styles.settleRule} />
                          <Text style={styles.settleRowText}>
                            {t("person.settle.row")} · {getCurrencyLabel(period.currency)}
                          </Text>
                          <View style={styles.settleRule} />
                        </Pressable>
                      ))
                    : null}
                  {!searching && !selecting && settledListPreference?.scope === flowScope &&
                  settledListPreference.hidden && isSettledCustomer(person) ? (
                    <Button
                      variant="secondary"
                      label={t("person.settle.visibility.show")}
                      onPress={() => void saveSettledListChoice(false)}
                    />
                  ) : null}

                  {/* Waiting and refused clerk attempts stay on the complete ledger. */}
                  {!searching && !selecting ? (
                    <CreditIntentList personId={person.id} vaultId={activeVaultId} allCurrencies />
                  ) : null}

                  {tallyNotes.failed && !selecting ? (
                    <Button
                      variant="secondary"
                      label={t("tallyNotes.loadFailed")}
                      icon="refresh-outline"
                      onPress={tallyNotes.reload}
                    />
                  ) : null}
                  {historyItems.length === 0 ? (
                    searching ? (
                      searchResultCount === 0 ? (
                        <EmptyState
                          title={t("person.search.empty.title")}
                          subtitle={t("person.search.empty.subtitle")}
                          isRTL={isRTL}
                        />
                      ) : null
                    ) : (settledTallyCount > 0 || hasSettledReceipts) &&
                      !effectiveShowFull ? null : (
                      <EmptyCustomer
                        person={person}
                        vaultId={activeVaultId}
                        subtitle={
                          canCreate
                            ? t("person.empty.subtitle")
                            : canAddTallyNote
                              ? t("tallyNotes.emptyLedger")
                              : undefined
                        }
                        onEdit={canEditPerson ? editCustomer : undefined}
                        onRemoved={() => router.back()}
                        removable={!hasShared && !hasHistory && !visibleCustomerNote?.note?.trim()}
                      />
                    )
                  ) : null}
                  {hintShown ? <TallyHint /> : null}
                  {reuseTallyRows || historyItems.length > 0 ? renderTallyHistory() : null}

                  {matchedFailedTallies.length > 0 ? (
                    <>
                      <Pressable
                        onPress={() => setFailedTalliesOpen((v) => !v)}
                        disabled={searching}
                        accessibilityRole="button"
                        accessibilityState={{
                          expanded: searching || failedTalliesOpen,
                          disabled: searching,
                        }}
                        style={[styles.foldRow, rowDir(isRTL)]}
                      >
                        <Text style={styles.historyRowText}>
                          {t("tab.notSent", { count: matchedFailedTallies.length })}
                        </Text>
                        {!searching ? (
                          <Ionicons
                            name={failedTalliesOpen ? "chevron-up" : "chevron-down"}
                            size={14}
                            color={colors.textSubtle}
                          />
                        ) : null}
                      </Pressable>
                      {searching || failedTalliesOpen ? (
                        <View
                          style={[styles.entriesCard, styles.preLinkCard]}
                          onLayout={(event) =>
                            entriesCardY.current.set(
                              `${flowScope}:failed`,
                              event.nativeEvent.layout.y,
                            )
                          }
                        >
                          <Text style={[styles.historyRowText, { padding: 14 }, textDir(isRTL)]}>
                            {t("tab.notSent.body")}
                          </Text>
                          {matchedFailedTallies.map((entry) => (
                            <View key={entry.id} {...inFold(entry.id, `${flowScope}:failed`)}>
                              <View style={styles.divider} />
                              <EntryRow
                                {...tallyRow(entry)}
                                refusalCode={notSent?.get(entry.id) ?? null}
                              />
                            </View>
                          ))}
                        </View>
                      ) : null}
                    </>
                  ) : null}

                  {tabHistory?.closed_reason === "account_deleted" ? (
                    <Text
                      style={[
                        styles.historyRowText,
                        { paddingHorizontal: 14, paddingVertical: 10 },
                        textDir(isRTL),
                      ]}
                    >
                      {t("export.record.closedDeleted")}
                    </Text>
                  ) : null}

                  {/* Pre-link history (D8). Visible but folded, in the settled-history
            row's visual language: these rows are the book as it was before
            the account became shared, their sum is already the opening tally
            on the tab, and nothing here can be edited (TabLinkedEntryError).
            An opened one says so, with the way that works. */}
                  {currencyPeriods.some((period) => period.financialTab) &&
                  matchedPreLink.length > 0 ? (
                    <>
                      <Pressable
                        onPress={() => setPreLinkOpen((v) => !v)}
                        disabled={searching}
                        accessibilityRole="button"
                        accessibilityState={{
                          expanded: searching || preLinkOpen,
                          disabled: searching,
                        }}
                        style={({ pressed }) => [
                          styles.foldRow,
                          rowDir(isRTL),
                          pressed && { opacity: 0.5 },
                        ]}
                      >
                        <Text style={styles.historyRowText}>
                          {t("tab.beforeLinking", { count: matchedPreLink.length })}
                        </Text>
                        {!searching ? (
                          <Ionicons
                            name={preLinkOpen ? "chevron-up" : "chevron-down"}
                            size={14}
                            color={colors.textSubtle}
                          />
                        ) : null}
                      </Pressable>
                      {searching || preLinkOpen ? (
                        <View
                          style={[styles.entriesCard, styles.preLinkCard]}
                          onLayout={(event) =>
                            entriesCardY.current.set(
                              `${flowScope}:before`,
                              event.nativeEvent.layout.y,
                            )
                          }
                        >
                          {matchedPreLink.map((entry, index) => (
                            <View key={entry.id} {...inFold(entry.id, `${flowScope}:before`)}>
                              {index > 0 ? <View style={styles.divider} /> : null}
                              <EntryRow {...tallyRow(entry)} onPhotos={openPhotos} />
                            </View>
                          ))}
                        </View>
                      ) : null}
                    </>
                  ) : null}
                  {chapterCoherent && !searching ? (
                    <SettledHistoryToggle
                      kind="tallies"
                      horizontalInset={16}
                      count={settledTallyCount}
                      hasHistory={hasSettledReceipts}
                      expanded={showFullHistory}
                      disabled={selecting || selectionBusy}
                      onToggle={() => {
                        if (
                          !filterIsCurrent() ||
                          searchingRef.current ||
                          selectionContext.current.selecting ||
                          selectionBusyRef.current
                        )
                          return;
                        setHistoryDisclosure((previous) => ({
                          key: layoutKey,
                          expanded: !(previous.key === layoutKey && previous.expanded),
                        }));
                      }}
                    />
                  ) : null}
                </HomeBalanceFilterSwipe>
                )}
              </ScrollView>
            </GestureDetector>

            {/* Keep the opaque dock fixed over the rows, including while a
                toast comes and goes. Received left, gave right in every locale. */}
            {showDock ? (
              <View
                testID="customer-actions"
                onLayout={(event) => {
                  measuredActionsHeight.current = event.nativeEvent.layout.height;
                  if (Platform.OS !== "ios" || !keyboardMoving.current) publishActionsHeight();
                }}
                style={styles.actions}
              >
                <SearchKeyboardFooter
                  closedPadding={20 + insets.bottom}
                  openPadding={8}
                  keyboardShown={compactDock}
                  style={styles.actionsContent}
                >
                  {/* While typing a search the entry buttons step aside so the
                  results above the keyboard get their room (0-1 rows before,
                  audit #31); they return with the keyboard's close. */}
                  {/* An offer after saving stands here, where no tally moves because of it. */}
                  {compactDock ? null : offerDueDate ? (
                    <DockNudge
                      testID="shared-due-offer"
                      icon="alarm-outline"
                      text={t("sharedDue.offer")}
                      action={t("sharedDue.chooseDate")}
                      onAction={() => {
                        if (!dueCandidate || !screenIsCurrent() || selectionBusyRef.current) return;
                        setDueCandidate(null);
                        dismissSearchKeyboard();
                        router.push({
                          pathname: "/person/[id]/reminders",
                          params: {
                            id: person.id,
                            vaultId: dueCandidate.link.vault_id,
                            dueTabId: dueCandidate.link.tab_id,
                            dueEntryId: dueCandidate.entryId,
                          },
                        });
                      }}
                      onClose={() => setDueCandidate(null)}
                    />
                  ) : offerMessage ? (
                    <DockNudge
                      testID="customer-ping-nudge"
                      icon="logo-whatsapp"
                      text={t("person.ping.nudge", { name: person.name })}
                      action={t("person.ping.nudgeSend")}
                      onAction={() => {
                        if (!screenIsCurrent()) return;
                        setPingNudge(false);
                        void sendPing();
                      }}
                      onClose={() => setPingNudge(false)}
                    />
                  ) : null}
                  {selecting || !showMoneyButtons || compactDock ? null : signedOut ? (
                    <SignedOutLine onSignIn={() => setSigningIn(true)} />
                  ) : (
                    <EntryActionPair
                      rtl={isRTL}
                      style={cancellingInvite && { opacity: 0.5 }}
                      incoming={{
                        label: entryActionLabels.incoming,
                        onPress: () => recordTally("payment"),
                      }}
                      outgoing={{
                        label: entryActionLabels.outgoing,
                        onPress: () => recordTally("debt"),
                      }}
                    />
                  )}
                  {!selecting && showNoteAction && !compactDock ? (
                    <Button
                      label={t("tallyNotes.add")}
                      icon="document-text-outline"
                      variant="notePaper"
                      loading={tallyNotes.busy}
                      onPress={() => {
                        if (screenIsCurrent() && tallyInteractionEnabled) tallyNotes.openComposer();
                      }}
                    />
                  ) : null}
                  {(ready ? hasHistory : hasTallies) ? (
                    <View style={styles.searchArea}>
                      <View style={styles.searchControls}>
                        <View style={styles.searchBox}>
                          <Ionicons
                            name="search-outline"
                            size={icon.trailing}
                            color={colors.textSubtle}
                          />
                          <TextInput
                            ref={searchInputRef}
                            value={searchQuery}
                            onChangeText={(value) => {
                              if (!searchIsCurrent()) return;
                              keepNewSearch();
                              setSearchQuery(value);
                            }}
                            onPress={
                              Platform.OS === "android"
                                ? () => {
                                    if (searchIsCurrent()) setSearchFocused(true);
                                  }
                                : undefined
                            }
                            onFocus={() => {
                              if (searchIsCurrent()) setSearchFocused(true);
                            }}
                            onBlur={() => {
                              if (routeIsCurrent()) setSearchFocused(false);
                            }}
                            placeholder={t("person.search.placeholder")}
                            accessibilityLabel={t("person.search.placeholder")}
                            placeholderTextColor={colors.textSubtle}
                            style={[styles.searchInput, textDir(isRTL)]}
                            returnKeyType="search"
                            submitBehavior="blurAndSubmit"
                            onSubmitEditing={dismissSearchKeyboard}
                            autoCorrect={false}
                            maxLength={500}
                          />
                          <SearchControlSlot
                            visible={searchQuery.length > 0}
                            width={TOUCH_MIN}
                            height={TOUCH_MIN}
                            style={styles.clearSearchLTR}
                          >
                            <Pressable
                              onPress={() => {
                                if (searchIsCurrent()) setSearchQuery("");
                              }}
                              accessibilityRole="button"
                              accessibilityLabel={t("person.search.clear")}
                              style={styles.clearSearch}
                            >
                              <Ionicons
                                name="close"
                                size={icon.trailing}
                                color={colors.textSubtle}
                              />
                            </Pressable>
                          </SearchControlSlot>
                        </View>
                        <Pressable
                          onPress={() => {
                            if (!searchIsCurrent()) return;
                            dismissSearchKeyboard();
                            setDateSheetVisible(true);
                          }}
                          accessibilityRole="button"
                          accessibilityLabel={
                            dateRange
                              ? t("person.date.active", { range: dateRangeLabel })
                              : t("person.date.title")
                          }
                          accessibilityState={{ selected: dateRange != null }}
                          style={[styles.dateButton, dateRange && styles.dateButtonActive]}
                        >
                          <Ionicons
                            name="calendar-outline"
                            size={icon.row}
                            color={dateRange ? colors.textEmphasis : colors.textSubtle}
                          />
                        </Pressable>
                        <SearchControlSlot
                          visible={dismissControlVisible}
                          width={TOUCH_MIN}
                          height={TOUCH_MIN}
                          collapse
                          // Opening keeps its existing motion. Closing commits a
                          // numeric width with willHide, without a second JS tween.
                          animate={Platform.OS === "ios" && dismissControlVisible}
                          gap={8}
                          isRTL={false}
                        >
                          <Pressable
                            onPress={dismissSearchKeyboard}
                            accessibilityRole="button"
                            accessibilityLabel={t("common.hideKeyboard")}
                            style={styles.dateButton}
                          >
                            <Ionicons
                              name="chevron-down"
                              size={icon.row}
                              color={colors.textEmphasis}
                            />
                          </Pressable>
                        </SearchControlSlot>
                      </View>
                    </View>
                  ) : null}
                </SearchKeyboardFooter>
              </View>
            ) : null}
            {showDock && pageFocused ? <ToastHost bottom={actionsHeight + TOAST_GAP} /> : null}
          </View>
        </SearchKeyboardFrame>
      </View>
      {tallyNotes.dialogs}
      <TallyDateFilterSheet
        visible={dateSheetVisible}
        contextKey={flowScope}
        range={dateRange}
        calendar={calendar}
        isRTL={isRTL}
        onChange={(range) => {
          if (!searchIsCurrent()) return;
          keepNewSearch();
          setDateRange(range);
        }}
        onDismiss={() => {
          if (routeIsCurrent()) setDateSheetVisible(false);
        }}
      />

      {tallyActions.dialogs}
      {signingIn ? (
        <SignInHere
          onClose={() => setSigningIn(false)}
          onSignedIn={() => {
            setSigningIn(false);
            void load();
          }}
        />
      ) : null}

      <ConfirmDialog
        visible={!!visibleRemovalConfirmation}
        title={t("tab.removal.requestTitle")}
        description={t("tab.removal.requestBody", {
          count: removalConfirmation?.targets.length ?? 0,
        })}
        confirmLabel={t("tab.removal.request")}
        cancelLabel={editText("keep")}
        guarded
        onConfirm={() => {
          if (removalConfirmation) void performRemoval(removalConfirmation);
        }}
        onCancel={() => {
          if (removalConfirmationRef.current !== removalConfirmation) return;
          removalConfirmationRef.current = null;
          setRemovalConfirmation(null);
        }}
      />

      {comparing && activeVaultId && (
        <BalanceCheck
          // LiveLinkSheet beside it has the plain key. Two neighbours with one key are
          // mixed up when one of them goes: the comparison then stays on the screen.
          key={`compare:${flowScope}`}
          vault={activeVaultId}
          personId={id}
          onClose={closeComparison}
        />
      )}
      <ExportSheet
        visible={exportSheetVisible}
        contextKey={`${getAccountIdSync()}:${activeVaultId}:${id}`}
        title={t("personEdit.export")}
        kind="person"
        onDismiss={() => setExportSheetVisible(false)}
        onExport={(format, destination, options) => void onExport(format, destination, options)}
      />
      <LiveLinkSheet
        key={flowScope}
        open={canLink ? sendSheet : null}
        target={{
          vaultId: activeVaultId ?? "",
          relationshipId: linkRelation ?? "",
          personId: person.id,
          name: person.name,
          phone: person.phone,
        }}
        onSendBill={() => void sendPing()}
        onSignIn={() => { if (screenIsCurrent()) router.push("/sign-in"); }}
        onDismiss={() => setSendSheet(null)}
      />

      <BottomSheet
        visible={sheetFor !== null}
        title={
          sheetFor
            ? `${formatAmount(sheetFor.amount_afn)} ${getCurrencyLabel(sheetFor.currency ?? person.currency ?? selectedCurrency)}`
            : undefined
        }
        description={sheetView?.reasons.map(recordText).join(" ") || undefined}
        onDismiss={() => setSheetFor(null)}
        actions={sheetActions}
      />

      {/* ---- Mutual tab sheets & dialogs ---- */}

      <LinkAccountDialog
        visible={inviteVisible}
        person={person}
        myLabel={myLabel}
        link={managementLink?.closed_at == null ? managementLink : null}
        currency={managementCurrency ?? person.currency ?? selectedCurrency}
        currencies={managementLink?.group_id ? managementCurrencies : undefined}
        onLinked={(created) => {
          void load();
        }}
        onCancelled={() => {
          setManagementCurrency(null);
        }}
        isCurrent={screenIsCurrent}
        onDismiss={() => {
          setInviteVisible(false);
          void load();
        }}
        onAuthRequired={() => {
          void (async () => {
            await setAppMeta("pending_tab_person", person.id);
            router.push("/sign-in");
          })().catch(() => toast.push(t("tab.link.failed"), "error"));
        }}
      />

      {/* Manage sheet behind the linked chip. Re-share and regenerate exist
          only for party a (the link is B's credential, D11); unlink is
          either side's right and closes the tab for both. Every question is
          asked in the sheet itself. */}
      <BottomSheet
        visible={linkedSheetVisible}
        title={
          choosingLink ? t("entry.currency.label") : `${person.name} · ${managementCurrencyLabel}`
        }
        description={choosingLink ? undefined : linkDescription(managementLink)}
        onDismiss={() => setLinkedSheetVisible(false)}
        actions={
          choosingLink
            ? legacyLinkedPeriods.map(({ currency, tab }) => ({
                label: getCurrencyLabel(currency),
                step: {
                  title: `${person.name} · ${getCurrencyLabel(currency)}`,
                  description: linkDescription(tab),
                  actions: linkActions(tab),
                },
              }))
            : linkActions(managementLink)
        }
      />
      <ConfirmDialog
        visible={confirmUnlink}
        title={t(unlinkRequest?.invitation ? "tab.invite.cancel" : "tab.unlink.title", {
          name: person.name,
        })}
        description={[
          unlinkRequest?.currencies,
          t(unlinkBody(unlinkRequest?.target, !!unlinkRequest?.invitation)),
        ]
          .filter(Boolean)
          .join(" · ")}
        confirmLabel={
          cancellingInvite
            ? t("common.loading")
            : unlinkRequest?.invitation
              ? editText("takeBackInvite")
              : t("tab.unlink")
        }
        cancelLabel={unlinkRequest?.invitation ? t("common.back") : undefined}
        destructive={!unlinkRequest?.invitation}
        onConfirm={() => void onUnlink()}
        onCancel={() => {
          if (!unlinking.current) dismissUnlink();
        }}
      />

      {pingEditor ? <WhatsAppMessageEditor {...pingEditor} /> : null}
      {/* Per-send message-language picker (bill language is 'ask'). */}
      <OptionSheet
        visible={askLangVisible}
        title={t("share.askLang.title")}
        options={[
          { key: "fa", label: t("settings.language.option.fa") },
          { key: "ps", label: t("settings.language.option.ps") },
          { key: "en", label: t("settings.language.option.en") },
        ]}
        selected=""
        onSelect={(k) => {
          // OptionSheet's Modal stays mounted throughout its 220 ms exit.
          // Claim the choice now; a fast offline share must not permit a
          // second tap there or open WhatsApp over the native sheet.
          if (pingLanguageChosen.current || pingBusyRef.current) return;
          pingLanguageChosen.current = true;
          setAskLangVisible(false);
          pingSheetGoneAt.current = Date.now() + 220;
          void sendPing(k as LocaleCode);
        }}
        onDismiss={() => {
          pingLanguageChosen.current = true;
          setAskLangVisible(false);
        }}
        isRTL={isRTL}
      />

      <ConfirmDialog
        visible={confirmSettle || showSettledListPrompt}
        title={t(showSettledListPrompt ? "person.settle.visibility.title" : "person.settle.confirm.title")}
        description={showSettledListPrompt
          ? t("person.settle.visibility.description")
          : `${getCurrencyLabel(settlementTarget?.currency ?? person.currency ?? selectedCurrency)} · ${t(
              settlementTarget?.financialTab ? "tab.settle.confirm" : "person.settle.confirm.body",
              { name: person.name },
            )}`}
        confirmLabel={t(
          showSettledListPrompt
            ? "person.settle.visibility.keep"
            : settling
              ? "common.loading"
              : "person.settle.confirm.cta",
        )}
        cancelLabel={showSettledListPrompt ? t("person.settle.visibility.hide") : undefined}
        stacked={showSettledListPrompt}
        onConfirm={showSettledListPrompt ? () => void saveSettledListChoice(false) : onSettle}
        onCancel={showSettledListPrompt ? () => void saveSettledListChoice(true) : () => { if (!settlingRef.current) setConfirmSettle(false); }}
        onDismiss={showSettledListPrompt ? () => setSettledListPrompt(null) : undefined}
      />
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  tallyFilterChips: { paddingHorizontal: 16, paddingBottom: 12, gap: 8 },
  tallyFilterHeading: { alignItems: "center", gap: 12 },
  tallyFilterClearButton: { maxWidth: "50%" },
  tallyFilterClear: { ...typography.bodySm, color: colors.textEmphasis },
  tallyFilterCount: { flex: 1, minWidth: 0 },
  tallyFilterChipRow: { flexWrap: "wrap", alignItems: "center", gap: 8, width: "100%" },
  tallyFilterChip: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    maxWidth: "100%",
    minWidth: 0,
    flexShrink: 1,
    minHeight: 32,
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderWidth: 1,
    borderColor: colors.borderDefault,
    borderRadius: 20,
  },
  tallyFilterChipLabel: { flexShrink: 1 },
  container: { flex: 1, backgroundColor: colors.bgDefault },
  fillCenter: { flex: 1, alignItems: "center", justifyContent: "center" },
  notFoundText: { fontSize: 14, fontFamily: fonts.sansRegular, color: colors.textSubtle },
  // One compact action group with separate 44pt targets, mirrored in Dari.
  // The 10pt between header actions lives in the row's gap: a margin on
  // one side of the button landed on the outer edge in Dari's reversed row,
  // leaving 2pt between the icons (audit #11).
  headerSide: { flexShrink: 0, alignItems: "center" },
  headerActions: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "flex-end",
    gap: 10,
  },
  headerIdentity: { flex: 1, minWidth: 0, alignItems: "center", paddingHorizontal: 4 },
  headerTitleRow: { maxWidth: "100%", alignItems: "center", justifyContent: "center", gap: 6 },
  headerName: {
    ...typography.title,
    fontFamily: fonts.sansBold,
    color: colors.textEmphasis,
    textAlign: "center",
    flexShrink: 1,
    minWidth: 0,
  },
  headerShare: {
    minWidth: TOUCH_MIN,
    minHeight: TOUCH_MIN,
    alignItems: "center",
    justifyContent: "center",
    borderRadius: radius.sm,
  },
  headerNav: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
    paddingHorizontal: 8,
    paddingVertical: 4,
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
  hiddenBalances: { display: "none" },
  iconBtn: {
    // 40 + the hitSlop={8} on every consumer = a 56px target, so the visible
    // box stays 40 (growing it would push the header chrome down 4px).
    width: 40,
    height: 40,
    borderRadius: radius.sm,
    alignItems: "center",
    justifyContent: "center",
  },
  // Read-only chip shown in place of the edit button for a viewer.
  readOnlyChip: {
    maxWidth: "100%",
    flexDirection: "row",
    alignItems: "center",
    gap: 3,
    paddingHorizontal: 8,
    paddingVertical: 5,
    borderRadius: radius.pill,
    backgroundColor: colors.bgMuted,
  },
  readOnlyChipText: {
    flexShrink: 1,
    fontSize: 11,
    fontFamily: fonts.sansMedium,
    color: colors.textSubtle,
  },
  info: { paddingHorizontal: 16, paddingTop: 4, paddingBottom: 20 },
  balanceSide: { minWidth: 0, paddingHorizontal: 14, paddingVertical: 10 },
  balanceFlowCurrency: {
    ...typography.caption,
    color: colors.textSubtle,
    paddingHorizontal: 12,
    paddingTop: 8,
    writingDirection: "ltr",
  },
  metadata: { gap: 10, marginBottom: 12 },
  inviteCard: {
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.borderDefault,
    backgroundColor: colors.bgSubtle,
    borderRadius: radius.md,
    paddingHorizontal: 12,
    paddingTop: 10,
    paddingBottom: 4,
  },
  inviteStatus: { alignItems: "center", gap: 8, paddingVertical: 4 },
  linkWaiting: { ...typography.label, color: colors.textEmphasis, flexShrink: 1 },
  inviteActions: {
    flexWrap: "wrap",
    columnGap: 14,
  },
  inviteAction: {
    minHeight: TOUCH_MIN,
    justifyContent: "center",
    alignItems: "center",
    gap: 5,
  },
  inviteActionLabel: { ...typography.bodySm, color: colors.textEmphasis, flexShrink: 1 },
  groups: {
    fontSize: 13,
    fontFamily: fonts.sansRegular,
    color: colors.textSubtle,
    marginTop: 4,
  },
  unread: { opacity: 0 },
  unreadText: { paddingHorizontal: 20, paddingVertical: 24 },
  unsyncedNote: {
    fontSize: 12,
    fontFamily: fonts.sansRegular,
    color: colors.textSubtle,
    marginTop: 6,
  },
  searchArea: { gap: 4 },
  searchControls: { flexDirection: "row", direction: "ltr", alignItems: "center", gap: 8 },
  dateButton: {
    minWidth: TOUCH_MIN,
    minHeight: TOUCH_MIN,
    alignItems: "center",
    justifyContent: "center",
    borderWidth: 1,
    borderColor: colors.borderDefault,
    borderRadius: radius.sm,
  },
  dateButtonActive: { backgroundColor: colors.bgMuted, borderColor: colors.borderEmphasis },
  searchBox: {
    flex: 1,
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    borderWidth: 1,
    borderColor: colors.borderDefault,
    borderRadius: radius.sm,
    paddingHorizontal: 12,
    minHeight: TOUCH_MIN,
  },
  searchInput: { ...typography.body, flex: 1, color: colors.textEmphasis, paddingVertical: 10 },
  clearSearch: {
    width: TOUCH_MIN,
    height: TOUCH_MIN,
    flexShrink: 0,
    justifyContent: "center",
    alignItems: "center",
  },
  // The Activity stays LTR, so choose the outer physical edge explicitly.
  clearSearchLTR: { marginRight: -12 },
  clearSearchRTL: { marginLeft: -12 },
  searchSummary: { ...typography.bodySm, color: colors.textSubtle },
  actions: {
    flexDirection: "column",
    paddingHorizontal: 16,
    paddingTop: 12,
    backgroundColor: colors.bgDefault,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: colors.borderSubtle,
    position: "absolute",
    left: 0,
    right: 0,
    bottom: 0,
  },
  actionsContent: { gap: 10 },
  // One bordered card around all tallies (same as the home people list). No
  // per-row corner emulation, so no blank-row-on-reorder bug.
  entriesCard: {
    marginHorizontal: 16,
    marginTop: 8,
    borderWidth: 1,
    borderColor: colors.borderDefault,
    borderRadius: radius.md,
    overflow: "hidden",
    backgroundColor: colors.bgDefault,
  },
  divider: { height: 1, backgroundColor: colors.borderDefault },
  // Settle-up ruled line — ledger furniture, not a button. Sits between the
  // action row and the entries card only when settlement is possible.
  settleRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
    marginHorizontal: 24,
    marginTop: 16,
    marginBottom: 4,
    // Was 32 — the one control that rules off an account was under the HIG
    // floor with no hitSlop. Grown rather than hitSlop'd because this row
    // stands alone between the action buttons and the entries card (nothing
    // tappable within 20px), and alignItems:"center" keeps the ruled line
    // optically where it was; only the surrounding air changes.
    minHeight: TOUCH_MIN,
  },
  settleRule: {
    flex: 1,
    height: StyleSheet.hairlineWidth,
    backgroundColor: colors.textSubtle,
    opacity: 0.5,
  },
  settleRowText: {
    flexShrink: 1,
    textAlign: "center",
    fontSize: 12,
    fontFamily: fonts.sansMedium,
    color: colors.textSubtle,
  },
  // Dated ruled-off line between chapters in the full-history view.
  chapterLine: {
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
    paddingHorizontal: 14,
    paddingVertical: 12,
    backgroundColor: colors.bgMuted,
  },
  chapterLineText: {
    flexShrink: 1,
    fontSize: 11,
    fontFamily: fonts.sansMedium,
    color: colors.textSubtle,
  },
  // Secondary labels for retained history and failed sends.
  historyRowText: {
    flexShrink: 1,
    fontSize: 12,
    fontFamily: fonts.sansMedium,
    color: colors.textSubtle,
  },
  // "Before linking · N" fold for the original private pages.
  foldRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 4,
    paddingVertical: 14,
    minHeight: TOUCH_MIN,
  },
  // Frozen pages sit on the muted ground the chapter lines use, so the eye
  // reads them as history the moment the fold opens.
  preLinkCard: { marginTop: 0, backgroundColor: colors.bgMuted },
});
