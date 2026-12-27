import {
  useCallback,
  useContext,
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type FormEvent,
} from "react";
import { Input } from "../../components/ui/input";
import { DateTimeField } from "./DateField";
import { MetalWeight } from "./MetalWeight";
import { editCopy, leftAfterEach, metalOf, metalUnitLabel } from "../../lib/mobile-domain";
import { refreshWebProDisplays, WebProAccess } from "./WebPro";
import { SelectField } from "../../components/ui/select-field";
import { useToast } from "../../components/Toast";
import { useI18n, type Lang } from "../../lib/i18n";
import { useWebEntryLabels } from "../../lib/web-entry-action-labels";
import { MediaPicker, useMediaDrafts, useMediaHistory } from "./TallyMedia";
import { getWebSession, isSameWebSession, WebApiError } from "../../lib/web-auth";
import type { WebEntry, WebLedger, WebPerson } from "../../lib/web-ledger";
import {
  WebStockError,
  createWebEntry,
  hasPendingWebWrite,
  saveTallyStock,
} from "../../lib/web-ledger";
import { forgetTabCopies, keepTabCopies, readTabCopies } from "../../lib/web-copies";
import { inventoryChange, type InventoryChange, type TallyStock } from "../../lib/web-inventory";
import { WebLedgerError } from "../../lib/web-ledger-protocol";
import { outboxStopped, waitsForLimit } from "../../lib/web-outbox";
import { keepsRecords, saveStock } from "../../lib/web-record-saves";
import {
  mergeWebTab,
  mergeWebTabs,
  saveShared,
  withSharedAnswers,
  withUnsentShared,
} from "../../lib/web-shared-work";
import { inventoryCopy } from "./inventory-copy";
import { useStockPicker } from "./StockPicker";
import { InventoryModuleVisible } from "./use-inventory";
import { ReceiptMethodPicker } from "./ReceiptMethodPicker";
import { workspaceCopy } from "./copy";
import { AmountLabel, Button, CardAmount, Icon } from "./WorkspaceUI";
import { EditNoteButton, EntryNote, HawalaHistoryAccess } from "./EntryNote";
import {
  CURRENCIES,
  canClassifyReceipt,
  getCurrencyNameForLocale,
  receiptForTally,
  type ReceiptMethod,
} from "../../lib/mobile-domain";
import {
  canCancelWebInvitation,
  cancelWebInvitation,
  cancelWebInvitationDraft,
  closeWebSharedAccount,
  createWebTabGroup,
  ensureWebTabCurrency,
  loadWebSharedTabs,
  newWebTabGroupDraft,
  regenerateWebSharedLink,
  settleWebTab,
  webInvitationState,
  type WebTab,
  type WebTabAppend,
  type WebTabChange,
  type WebTabEntry,
  type WebTabGroupDraft,
  type WebTabRecordingMode,
  type WebTabResponse,
} from "../../lib/web-tabs";
import {
  amountInput,
  entryTimestamp,
  eventTime,
  localDateValue,
  localTimeValue,
  minorUnits,
  money,
} from "./model";
import { sharedTalliesCopy, type SharedTalliesCopy } from "./shared-tallies-copy";
import { SharedDueReminder } from "./SharedDueReminder";
import { BalanceCheck } from "./BalanceCheck";
import { notKept, unsentCopy } from "./unsent-copy";
import { UnsentRows, useOutbox } from "./UnsentWork";
import {
  sharedDirectionFor,
  sharedAccountCanStart,
  sharedContactActive,
  sharedDueOfferEntry,
  sharedHistoryCSV,
  sharedPeriodCanSettle,
} from "./shared-tallies-model";
import { SharedTallyRows } from "./SharedTallyRows";
import type { SharedDraft } from "./SharedTallyEditor";
import type { TallyPlaces } from "./tally-entry";
import { amountText } from "./tally-form-model";
import { TallyProblem } from "./tally-problem";
import { showTally, TallyList, TallyRow, type TallyRowParts } from "./TallyRow";
import { usePrivateTallies, type TallyRoads } from "./use-private-tallies";
import { useSharedTallies, type SharedSave } from "./use-shared-tallies";
import { useKnownFacts } from "./use-tally-facts";
import "./EntryHistory.css";
import "./SharedTallies.css";

type Props = {
  ledger: WebLedger;
  ledgerRefreshing?: boolean;
  person: WebPerson;
  /** Whose tallies these are and what may be done with them. */
  places: TallyPlaces;
  /** The ways to another customer, a hawala, a bill or a transfer. */
  roads: TallyRoads;
  /** The tally that was saved a moment ago. */
  opened?: string;
  /** The server answers. Settling, sharing and closing need it. */
  online: boolean;
  /** A tally, or an answer to one, can be saved now, here or on the server. */
  canRecord: boolean;
  onChanged: () => Promise<void>;
  onSettled?: () => Promise<void>;
  onInvitationCancelled?: () => void;
  refreshKey?: number;
  onPendingChange?: (pending: boolean) => void;
};
type AccountAction = "settle" | "close";

function failureMessage(error: unknown, c: SharedTalliesCopy, lang: Lang) {
  const kept = notKept(error, lang);
  if (kept) return kept;
  if (error instanceof WebLedgerError)
    return error.code === "permission_denied" ? c.permission : c.changed;
  const code = error instanceof WebApiError ? error.code : "";
  if (code === "pro_required") refreshWebProDisplays();
  if (code === "credit_limit_exceeded") return c.credit;
  if (code === "invitation_already_joined") return c.alreadyJoined;
  if (error instanceof WebApiError && [403, 404, 410].includes(error.status)) return c.permission;
  if (error instanceof WebApiError && error.status === 409) return c.changed;
  return c.saveError;
}
function uncertainResult(error: unknown) {
  return !(error instanceof WebApiError) || error.status === 0 || error.status >= 500;
}
function signedAmount(value: string, c: SharedTalliesCopy) {
  const amount = minorUnits(value);
  return {
    amount: money(amount),
    description: amount > 0n ? c.collect : amount < 0n ? c.pay : c.clear,
    side: amount > 0n ? "collect" : amount < 0n ? "pay" : "even",
  };
}
function defaultDateTime(now: number) {
  return `${localDateValue(now)}T${localTimeValue(now)}`;
}
export function SharedTallies({
  ledger,
  ledgerRefreshing,
  person,
  places,
  roads,
  opened,
  online,
  canRecord,
  onChanged,
  onSettled,
  onInvitationCancelled,
  refreshKey,
  onPendingChange,
}: Props) {
  const { lang } = useI18n();
  const hawalaHistory = useContext(HawalaHistoryAccess);
  const showInventory = useContext(InventoryModuleVisible);
  const gold = useContext(WebProAccess) === "active";
  const c = sharedTalliesCopy[lang];
  const { takeBackInvite, inviteTaken } = editCopy[lang];
  const labels = useWebEntryLabels(lang, c);
  const id = useId();
  const toast = useToast();
  const keeps = keepsRecords(ledger);
  const unsent = useContext(UnsentRows);
  const { items } = useOutbox();
  // What the server said, and beside it the work that it does not have yet.
  const [known, setKnown] = useState<WebTabResponse[]>([]);
  const periods = useMemo(
    () => withUnsentShared(known, items, getWebSession()?.user.name),
    [known, items],
  );
  // The outbox forgets an answer sooner than the next download brings it here.
  useEffect(() => setKnown((now) => withSharedAnswers(now, items)), [items, known]);
  const linkedPrivate = opened && ledger.shared_private_entries?.find((entry) =>
    entry.id === opened && entry.relationship_id === person.relationship_id);
  const [currency, setCurrency] = useState(
    (linkedPrivate && linkedPrivate.currency) || ledger.default_entry_currency,
  );
  const [periodID, setPeriodID] = useState("");
  const [loading, setLoading] = useState(true);
  const [readError, setReadError] = useState<"" | "network" | "failed">("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [entryType, setEntryType] = useState<"debt" | "payment" | null>(null);
  const [savedEntryID, setSavedEntryID] = useState("");
  const [editingStock, setEditingStock] = useState("");
  // A slow or temporarily unavailable reminder endpoint must not surface a
  // prompt minutes later or when the user returns to this browser tab.
  useEffect(() => {
    if (!savedEntryID) return;
    const forget = () => setSavedEntryID("");
    const timer = window.setTimeout(forget, 30_000);
    document.addEventListener("visibilitychange", forget);
    return () => {
      window.clearTimeout(timer);
      document.removeEventListener("visibilitychange", forget);
    };
  }, [savedEntryID]);
  const [action, setAction] = useState<AccountAction | null>(null);
  const [invitation, setInvitation] = useState("");
  const [newCurrency, setNewCurrency] = useState("");
  const [addingCurrency, setAddingCurrency] = useState(false);
  const [manageOpen, setManageOpen] = useState(false);
  const input = useRef({ ledger, person, onChanged });
  input.current = { ledger, person, onChanged };
  const identity = useRef(getWebSession());
  const mounted = useRef(true);
  const version = useRef(0);
  const readController = useRef<AbortController | null>(null);
  const writeController = useRef<AbortController | null>(null);
  const writing = useRef(false);
  const refreshing = useRef(false);
  const settlementID = useRef<string | null>(null);
  const current = () => mounted.current && isSameWebSession(getWebSession(), identity.current);
  const reload = useCallback(async () => {
    readController.current?.abort();
    const controller = new AbortController();
    readController.current = controller;
    const requested = ++version.current;
    const fresh = () =>
      !controller.signal.aborted && requested === version.current && current();
    setLoading(true);
    setReadError("");
    const { ledger, person } = input.current;
    const session = identity.current;
    const copy = session && readTabCopies(session, ledger, person);
    void copy?.then((saved) => {
      if (saved && fresh()) setKnown((now) => (now.length ? now : saved));
    });
    try {
      const next = await loadWebSharedTabs(ledger, person, controller.signal);
      if (!fresh()) return;
      setKnown((now) => mergeWebTabs(now, next));
      if (session) void keepTabCopies(session, ledger, next).catch(() => {});
    } catch (cause) {
      // The saved copy may take a moment longer than a refused connection.
      await copy;
      if (!fresh()) return;
      if (cause instanceof WebApiError && [401, 403, 404, 410].includes(cause.status)) {
        setKnown([]);
        if (session)
          void forgetTabCopies(
            session,
            ledger.vault_id,
            (person.shared?.tabs ?? []).map(({ id }) => id),
          );
      }
      setReadError(cause instanceof WebApiError && cause.status === 0 ? "network" : "failed");
    } finally {
      if (fresh()) setLoading(false);
    }
  }, [ledger.vault_id, person.relationship_id]);
  useEffect(() => {
    mounted.current = true;
    void reload();
    return () => {
      mounted.current = false;
      ++version.current;
      readController.current?.abort();
      writeController.current?.abort();
    };
  }, [reload]);
  const previousRefresh = useRef(refreshKey);
  useEffect(() => {
    if (previousRefresh.current !== refreshKey) {
      previousRefresh.current = refreshKey;
      void reload();
    }
  }, [refreshKey, reload]);
  async function refreshBoth() {
    if (!online || writing.current || refreshing.current || !current()) return;
    refreshing.current = true;
    const before = version.current;
    setLoading(true);
    setReadError("");
    try {
      await input.current.onChanged();
      // A parent refresh may already have scheduled the new tab read through
      // refreshKey. A manual refresh never calls back into the parent twice.
      if (current() && version.current === before) await reload();
    } catch {
      if (current() && version.current === before) {
        setReadError("failed");
        setLoading(false);
      }
    } finally {
      refreshing.current = false;
    }
  }
  const [target, setTarget] = useState(opened);
  const wanted = target && periods.find((p) => p.entries.some((e) => e.id === target));
  if (wanted) {
    setTarget(undefined);
    setCurrency(wanted.tab.currency);
    setPeriodID(wanted.tab.id);
  }
  const currencies = [...new Set(periods.map((item) => item.tab.currency))];
  const selectedCurrency = currencies.includes(currency) ? currency : currencies[0];
  const choices = periods.filter((item) => item.tab.currency === selectedCurrency);
  const selected =
    choices.find((item) => item.tab.id === periodID) ??
    [...choices].reverse().find((item) => item.tab.closed_at_ms == null) ??
    choices.at(-1);
  const tab = selected?.tab;
  const arrived = useRef("");
  useEffect(() => {
    if (opened && arrived.current !== opened && selected?.entries.some((e) => e.id === opened)) {
      arrived.current = opened;
      showTally(opened);
    }
  }, [opened, selected]);
  const access = tab?.access;
  const pendingInvitation =
    tab && webInvitationState(tab)
      ? tab
      : periods.find((period) => webInvitationState(period.tab))?.tab;
  const invitationState = pendingInvitation && webInvitationState(pendingInvitation);
  const canKeepPrivate = !!pendingInvitation && canCancelWebInvitation(pendingInvitation);
  const joined =
    !!tab &&
    tab.closed_at_ms == null &&
    !tab.unjoined_invitation &&
    tab.parties.a.bound &&
    tab.parties.b.bound;
  const mutationActive = sharedContactActive(ledger, person);
  const waiting = unsent.has(person.relationship_id);
  /** For what only the server can do. It also waits for the work before it. */
  const unavailable =
    !online || busy || loading || !!readError || !mutationActive || waiting;
  /** For tallies, and for the answers to them. */
  const blocked = keeps ? !canRecord || busy || !mutationActive : unavailable;
  const latest = selected === choices.at(-1);
  // Without a connection the last copy is no error.
  const noCopy = readError === "network" && keeps && !loading && !known.length;
  const failed = !!readError && !noCopy && !(readError === "network" && keeps);
  const date = useCallback((stamp: number) => eventTime(stamp, lang), [lang]);

  async function refreshAfterCancellation() {
    const before = version.current;
    // The ledger response switches an unused invitation back to the private
    // pane. Let it do so before fetching every old shared period again.
    await input.current.onChanged().catch(() => {});
    if (current() && version.current === before) await reload();
  }

  // The saves of the rows, one after the other. What went wrong goes back to the row.
  const line = useRef<Promise<unknown>>(Promise.resolve());
  const saveRow: SharedSave = (work, kept) => {
    const saving = line.current.then(async () => {
      if (!current()) throw new TallyProblem(c.saveError);
      writing.current = true;
      const controller = new AbortController();
      writeController.current = controller;
      let done = false;
      try {
        const period = await work(controller.signal);
        done = true;
        if (!current()) return;
        if (period)
          setKnown((now) =>
            now.map((row) => (row.tab.id === period.tab.id ? mergeWebTab(row, period) : row)),
          );
        else if (!kept) await reload();
      } finally {
        writing.current = false;
        if (current()) {
          if (done) void input.current.onChanged().catch(() => {});
          // Somebody else was first, or this page is behind.
          else void refreshBoth();
        }
      }
    });
    line.current = saving.catch(() => {});
    return saving;
  };
  /** A new tally in the account that is open now with this customer. The ended part
   *  of an account, and what was written before it, stay as they are. */
  async function recordNew(
    code: string,
    { minor, side, occurred, note }: SharedDraft,
    request: string,
  ): Promise<string> {
    const { ledger, person } = input.current;
    const type = side === "gave" ? "debt" : "payment";
    const open = (code: string) =>
      periods.filter(({ tab }) => tab.currency === code && tab.closed_at_ms == null).at(-1)?.tab;
    let target = open(code);
    if (!target && person.shared?.private_writable) {
      const id = await createWebEntry(ledger, person, {
        type,
        amount: amountText(minor),
        currency: code,
        note,
        occurred_at_ms: occurred,
      });
      void onChanged().catch(() => {});
      return id;
    }
    if (!target) {
      // The account is open, and only this currency is missing in it.
      const beside = periods.find(({ tab }) => tab.group_id && tab.closed_at_ms == null)?.tab;
      if (!beside) throw new TallyProblem(c.changed);
      await saveRow(async (signal) => {
        const group = await ensureWebTabCurrency(beside, ledger, person, code, signal);
        target = group.tabs.find(({ tab }) => tab.currency === code)?.tab;
      }, false);
      if (!target) throw new TallyProblem(c.changed);
    }
    const tab = target;
    await saveRow(
      (signal) =>
        saveShared(
          { ledger, person, tab, keep: keeps, signal },
          {
            kind: "append",
            entry: {
              id: request,
              direction: sharedDirectionFor(tab.you, type),
              amount: amountText(minor),
              note,
              occurred_at_ms: occurred,
            },
          },
        ),
      keeps,
    );
    setPeriodID("");
    return request;
  }

  // `work` may answer with other words for what was saved.
  async function mutate(
    work: (signal: AbortSignal) => Promise<unknown>,
    action?: "cancel" | "settle" | "kept",
  ) {
    const kept = action === "kept";
    await line.current;
    if (
      (kept ? !canRecord : !online || loading || readError) ||
      writing.current ||
      !current() ||
      !sharedContactActive(input.current.ledger, input.current.person)
    )
      return false;
    writing.current = true;
    setBusy(true);
    setError("");
    const controller = new AbortController();
    writeController.current = controller;
    const cancelling = action === "cancel";
    try {
      const message = await work(controller.signal);
      if (controller.signal.aborted || !current()) return false;
      if (cancelling) {
        setInvitation("");
        setManageOpen(false);
        onInvitationCancelled?.();
      }
      toast.push(
        cancelling ? inviteTaken : typeof message === "string" ? message : c.saved,
        "success",
      );
      setAction(null);
      if (kept) {
        // It is on the page already, and the download can take its time.
        void input.current.onChanged().catch(() => {});
      } else if (cancelling) {
        await refreshAfterCancellation();
      } else {
        await reload();
        if (current()) {
          const afterWrite = action === "settle" && onSettled ? onSettled : input.current.onChanged;
          await afterWrite().catch(() => {});
        }
      }
      return true;
    } catch (cause) {
      if (!controller.signal.aborted && current()) {
        const message = failureMessage(cause, c, lang);
        if (cancelling) {
          toast.push(message, "error");
          // A simultaneous join or a lost response must not leave an old
          // invite link or a button that might close a participating account.
          setInvitation("");
          await refreshAfterCancellation();
        } else setError(message);
      }
      throw cause;
    } finally {
      writing.current = false;
      if (current()) setBusy(false);
    }
  }
  const run = (work: (signal: AbortSignal) => Promise<unknown>, action?: "settle") => {
    void mutate(work, action).catch(() => {});
  };
  async function save(
    change: WebTabChange,
    signal: AbortSignal,
    keep: boolean,
    stock?: TallyStock,
  ) {
    const { ledger, person } = input.current;
    await saveShared({ ledger, person, tab: tab!, keep, signal }, change, stock);
    if (keep && waitsForLimit(change.entry.id)) return unsentCopy[lang].limitWaits;
  }

  const scopeBalance = latest
    ? person.shared?.balances.find((item) => item.currency === selectedCurrency)
    : undefined;
  // The account answered a moment ago, and the list of customers is still on its way.
  // Both are the server's own figures, and the newer ones are shown.
  const binding = person.shared?.tabs.find(({ id }) => id === tab?.id);
  const ahead =
    !!tab &&
    !!binding &&
    tab.rev > binding.rev &&
    choices.length === 1 &&
    !waiting &&
    !Number(scopeBalance?.private ?? 0);
  const { recorded, confirmed: agreed, pending: open } = (!ahead && scopeBalance) || {};
  const financial = recorded ?? tab?.recorded_balance?.[tab.you] ?? "0";
  const confirmed = agreed ?? tab?.confirmed_balance?.[tab.you] ?? "0";
  const pending = open ?? tab?.pending_balance?.[tab.you] ?? "0";
  const cards = [
    { title: c.recorded, help: c.recordedHelp, value: financial },
    { title: c.confirmed, help: c.confirmedHelp, value: confirmed },
    { title: c.pending, help: c.pendingHelp, value: pending },
  ];
  const throughSeq = Math.max(0, ...(selected?.settlements ?? []).map((item) => item.through_seq));
  const left = useMemo(() => {
    if (!selected) return NOTHING_LEFT;
    const { you, recorded_balance } = selected.tab;
    const rows = [...selected.entries].sort((a, b) => b.seq - a.seq);
    const after = (balance: string) =>
      leftAfterEach(rows, Number(minorUnits(balance)), (entry) =>
        entry.kind === "void" ||
        entry.voided_by_entry_id != null ||
        (entry.status !== "accepted" && entry.status !== "recorded")
          ? null
          : Number(minorUnits(entry.amount)) *
            ((entry.direction === "a_to_b" ? "a" : "b") === you ? 1 : -1),
      );
    // While one of the two downloads is behind, the figures stay where they are. They
    // are only there when the tallies add up to the balance.
    const found = after(financial);
    return found.size ? found : after(recorded_balance?.[you] ?? "0");
  }, [selected, financial]);
  const media = useMediaHistory(
    ledger.vault_id,
    "shared",
    useMemo(
      () =>
        (selected?.entries ?? [])
          .filter((row) => row.kind === "entry" && !row.voided_by_entry_id && row.rev > 0)
          .map((row) => row.id),
      [selected],
    ),
    selected,
  );
  const desk = useSharedTallies({
    ledger,
    person,
    period: selected,
    latest,
    places,
    known: useKnownFacts({
      ledger,
      kind: "shared",
      count: selected?.entries.length ?? 0,
      photos: media.count,
      bills: false,
    }),
    // An ended part has no balance of its own any more that a change could move.
    balance: latest && tab ? Number(minorUnits(financial)) : null,
    left,
    keeps,
    canRecord,
    online,
    opened,
    onSave: saveRow,
    onRecord: recordNew,
    onRestored: () => void onChanged().catch(() => {}),
  });
  const canStock =
    showInventory && gold && ["owner", "editor", "manager"].includes(ledger.role);
  const goods = useCallback(
    (entry: WebTabEntry) =>
      canStock &&
      !!tab &&
      tab.closed_at_ms == null &&
      entry.kind === "entry" &&
      entry.voided_by_entry_id == null &&
      entry.created_by === tab.you &&
      entry.seq > throughSeq && (
        <button type="button" className="tally-link" onClick={() => setEditingStock(entry.id)}>
          {inventoryCopy[lang].title}
        </button>
      ),
    [canStock, tab, throughSeq, lang],
  );
  const stocked = selected?.entries.find((entry) => entry.id === editingStock);
  const exportBlocked = busy || (keeps ? !known.length : loading || !!readError);
  // Its offer is about the account as the server knows it.
  const server = known.find((period) => period.tab.id === tab?.id);
  const offerReady = server?.entries.some(
    (entry) => entry.id === savedEntryID && entry.rev <= server.tab.rev,
  );
  function exportHistory() {
    if (exportBlocked || !current()) return;
    const content = sharedHistoryCSV(
      person,
      periods,
      ledger.shared_private_entries ?? [],
      c,
      hawalaHistory ? lang : undefined,
      { label: unsentCopy[lang].notSent, server: withSharedAnswers(known, items) },
    );
    const url = URL.createObjectURL(new Blob([content], { type: "text/csv;charset=utf-8" }));
    const anchor = document.createElement("a");
    anchor.href = url;
    anchor.download = `kaata-shared-history-${localDateValue()}.csv`;
    anchor.click();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  return (
    <section className="shared-tallies" aria-label={c.title}>
      {media.dialog}
      <div className="shared-tallies-heading">
        <div>
          <h3>{c.title}</h3>
          {tab && (
            <p>
              {c[tab.recording_mode]}
              {tab.closed_at_ms != null ? ` · ${c.closed}` : ""}
            </p>
          )}
        </div>
        <BalanceCheck
          ledger={ledger}
          person={person}
          periods={periods}
          ready={!unavailable && !ledgerRefreshing && !error && !entryType && !action}
        />
        <button
          type="button"
          className="workspace-button icon-only"
          aria-label={c.refresh}
          title={c.refresh}
          disabled={!online || busy || loading}
          onClick={() => void refreshBoth()}
        >
          <Icon name="refresh" />
        </button>
      </div>
      {pendingInvitation && invitationState && (
        <div className="shared-invite-pending">
          <div>
            <strong>
              {invitationState === "declined"
                ? c.invitationDeclined
                : invitationState === "expired"
                  ? c.invitationExpired
                  : c.notJoined}
            </strong>
            {canKeepPrivate && <p>{c.cancelHelp}</p>}
          </div>
          {canKeepPrivate && (
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={unavailable || !!entryType || !!action || !!editingStock}
              onClick={() => {
                void mutate((signal) => cancelWebInvitation(pendingInvitation, signal), "cancel").catch(
                  () => {},
                );
              }}
            >
              {takeBackInvite}
            </Button>
          )}
        </div>
      )}
      {!online && !keeps && (
        <p className="shared-notice" role="status">
          {c.offline}
        </p>
      )}
      {failed && (
        <p className="shared-error" role="alert">
          {c.loadError}{" "}
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={!online || loading}
            onClick={() => void refreshBoth()}
          >
            {c.retry}
          </Button>
        </p>
      )}
      {loading && !periods.length ? (
        <p className="shared-notice" role="status">
          {c.loading}
        </p>
      ) : !selected ? (
        <p className="shared-notice" role="status">
          {noCopy ? unsentCopy[lang].missing : c.empty}
        </p>
      ) : (
        <>
          <div className="shared-selectors">
            {currencies.length > 1 && (
              <div>
                <label className="sr-only" htmlFor={`${id}-currency`}>
                  {c.currency}
                </label>
                <SelectField
                  id={`${id}-currency`}
                  dir={lang === "en" ? "ltr" : "rtl"}
                  value={selectedCurrency}
                  options={currencies.map((value) => ({ value, label: metalUnitLabel(value) }))}
                  disabled={busy || !!entryType || !!action}
                  onValueChange={(value) => {
                    setCurrency(value);
                    setSavedEntryID("");
                    setPeriodID("");
                    setError("");
                  }}
                />
              </div>
            )}
            <div>
              <label className="sr-only" htmlFor={`${id}-period`}>
                {c.period}
              </label>
              <SelectField
                id={`${id}-period`}
                dir={lang === "en" ? "ltr" : "rtl"}
                value={selected.tab.id}
                options={choices.map((item) => ({
                  value: item.tab.id,
                  label: `${item.tab.closed_at_ms == null ? c.current : c.closed} · ${date(item.tab.created_at_ms)}`,
                }))}
                disabled={busy || !!entryType || !!action}
                onValueChange={(value) => {
                  setPeriodID(value);
                  setSavedEntryID("");
                  setError("");
                }}
              />
            </div>
          </div>
          <div className="shared-balance-grid">
            {cards.map((card, index) => {
              const balance = signedAmount(card.value, c);
              return (
                <div
                  key={card.title}
                  className={`shared-balance ${index ? "" : "money-paper"}`}
                  data-side={balance.side}
                >
                  <p>{card.title}</p>
                  <CardAmount value={balance.amount} dir="ltr">
                    {balance.amount}
                    <small>{metalUnitLabel(tab!.currency)}</small>
                  </CardAmount>
                  <span>{balance.description}</span>
                  <small>{card.help}</small>
                </div>
              );
            })}
          </div>
          {!scopeBalance && <p className="shared-notice">{c.periodBalanceHelp}</p>}
          {scopeBalance?.private != null && minorUnits(scopeBalance.private) !== 0n && (
            <p className="shared-notice">
              {c.privateBalance} ·{" "}
              <bdi>
                {money(minorUnits(scopeBalance.private))} {metalUnitLabel(tab!.currency)}
              </bdi>
            </p>
          )}
          {access?.append && tab!.closed_at_ms == null ? (
            <div className="person-entry-actions">
              {(["payment", "debt"] as const).map((type) => (
                <button
                  key={type}
                  type="button"
                  className={`workspace-button ${type === "debt" ? "gave" : "received"}`}
                  disabled={blocked || !!entryType || !!action}
                  onClick={() => {
                    setSavedEntryID("");
                    setEntryType(type);
                    setError("");
                  }}
                >
                  <Icon name={type === "debt" ? "up" : "down"} />
                  {type === "debt" ? labels.outgoing : labels.incoming}
                </button>
              ))}
            </div>
          ) : (
            <p className="shared-notice">{c.viewOnly}</p>
          )}
          {entryType && (
            <SharedEntryForm
              key={tab!.id}
              vaultID={ledger.vault_id}
              person={person.name}
              tab={tab!}
              type={entryType}
              label={entryType === "debt" ? labels.outgoing : labels.incoming}
              busy={busy}
              keeps={keeps}
              online={
                (keeps ? canRecord : online && !loading && !readError) && mutationActive
              }
              onCancel={(uncertain) => {
                onPendingChange?.(hasPendingWebWrite());
                setEntryType(null);
                setError("");
                // The save may have reached the server after all.
                if (uncertain) void refreshBoth();
              }}
              onSave={async (request, goods, upload, confirmed) => {
                let uploaded = false;
                const saved = await mutate(async (signal) => {
                  const change = { kind: "append", entry: request } as const;
                  const message = confirmed
                    ? undefined
                    : await save(change, signal, keeps, goods);
                  if (current() && !signal.aborted) uploaded = await upload(request.id);
                  return message;
                }, keeps ? "kept" : undefined);
                if (saved && uploaded && current()) {
                  setEntryType(null);
                  // Edit and Delete stand in it, for what was written a moment ago.
                  desk.show(request.id);
                  if (joined && !document.hidden) setSavedEntryID(request.id);
                }
              }}
            />
          )}
          {online &&
            !readError &&
            mutationActive &&
            !entryType &&
            !action &&
            joined &&
            selected.entries.some(
              (entry) =>
                entry.kind === "entry" &&
                entry.seq > throughSeq &&
                !entry.voided_by_entry_id &&
                entry.status !== "disputed",
            ) && (
              <SharedDueReminder
                key={`${tab.id}:${tab.you}:${throughSeq}`}
                tab={tab}
                disabled={unavailable}
                firstEntryID={
                  server && offerReady
                    ? sharedDueOfferEntry(known, server, savedEntryID, throughSeq)
                    : ""
                }
                throughSeq={throughSeq}
                onOfferChecked={() => setSavedEntryID("")}
                date={date}
                mutate={mutate}
              />
            )}
          {error && !entryType && !action && (
            <p className="shared-error" role="alert">
              {error}
            </p>
          )}
          <div className="shared-history-title">
            <h4>{c.history}</h4>
            <button
              type="button"
              className="workspace-button collapsible"
              disabled={exportBlocked}
              title={c.exportHelp}
              onClick={exportHistory}
            >
              <Icon name="download" />
              <span className="workspace-button-text">{c.export}</span>
            </button>
            {sharedPeriodCanSettle(selected, financial, pending) && (
              <Button
                type="button"
                variant="outline"
                disabled={unavailable || !!entryType || !!action}
                onClick={() => {
                  settlementID.current = crypto.randomUUID();
                  setAction("settle");
                  setError("");
                }}
              >
                {c.settle}
              </Button>
            )}
          </div>
          {action && (
            <SharedActionDialog
              action={action}
              busy={busy}
              disabled={unavailable}
              error={error}
              onCancel={() => {
                setAction(null);
                setError("");
              }}
              onConfirm={() => {
                if (unavailable) return;
                if (action === "settle")
                  run((signal) => settleWebTab(tab!, settlementID.current!, signal), "settle");
                else run((signal) => closeWebSharedAccount(tab!, signal));
              }}
            />
          )}
          {desk.dialogs}
          {stocked && (
            <SharedStockDialog
              key={stocked.id}
              entry={stocked}
              currency={tab!.currency}
              ledger={ledger}
              person={person.name}
              direction={(stocked.direction === "a_to_b" ? "a" : "b") === tab!.you ? "out" : "in"}
              keeps={keeps}
              online={keeps ? canRecord : online}
              onClose={(saved) => {
                setEditingStock("");
                onPendingChange?.(hasPendingWebWrite());
                if (saved) toast.push(c.saved, "success");
              }}
            />
          )}
          <SharedTallyRows
            period={selected}
            rows={desk.rows}
            rowOf={desk.rowOf}
            lost={desk.lost}
            lostRowOf={desk.lostRowOf}
            locked={desk.locked}
            tools={media.button}
            more={goods}
            canChange={!!access?.amend || !!access?.void}
            date={date}
            lang={lang}
          />
          <PrivateHistory
            // Another currency has other tallies, and none of them is open.
            key={selectedCurrency}
            opened={linkedPrivate && linkedPrivate.currency === selectedCurrency ? opened : undefined}
            ledger={ledger}
            person={person}
            currency={selectedCurrency}
            places={places}
            roads={roads}
            onCorrect={async (entry, draft, request) => {
              const id = await recordNew(entry.currency, draft, request);
              desk.said(id, workspaceCopy[lang].saved);
              desk.reveal(id);
            }}
            onSettled={(saved) => {
              onPendingChange?.(hasPendingWebWrite());
              if (saved) void onChanged().catch(() => {});
            }}
          />
          {access?.manage && tab!.closed_at_ms == null && (
            <details
              className="person-details shared-management"
              open={manageOpen}
              onToggle={(event) => setManageOpen(event.currentTarget.open)}
            >
              <summary>
                <Icon name="settings" />
                {c.manage}
                <Icon name="chevron" />
              </summary>
              <div className="shared-actions">
                {tab!.you === "a" && webInvitationState(tab!) !== "declined" && (
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    disabled={unavailable || !!action || !!entryType}
                    onClick={() => {
                      run(async (signal) => {
                        const result = await regenerateWebSharedLink(tab!, signal);
                        if (current()) setInvitation(result.invite_url);
                      });
                    }}
                  >
                    {c.regenerate}
                  </Button>
                )}
                {tab!.group_id && (
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    disabled={unavailable || !!action || !!entryType}
                    onClick={() => setAddingCurrency(!addingCurrency)}
                  >
                    {c.addCurrency}
                  </Button>
                )}
                {tab!.closed_at_ms == null && !tab!.unjoined_invitation && (
                  <Button
                    type="button"
                    size="sm"
                    variant="ghost"
                    disabled={unavailable || !!action || !!entryType}
                    onClick={() => {
                      setAction("close");
                      setError("");
                    }}
                  >
                    {c.close}
                  </Button>
                )}
              </div>
              {addingCurrency && (
                <form
                  className="shared-currency-form"
                  onSubmit={(event) => {
                    event.preventDefault();
                    run((signal) =>
                      ensureWebTabCurrency(
                        tab!,
                        input.current.ledger,
                        input.current.person,
                        newCurrency,
                        signal,
                      ),
                    );
                  }}
                >
                  <label>
                    {c.currencyCode}
                    <SelectField
                      value={newCurrency}
                      placeholder={c.addCurrency}
                      dir={lang === "en" ? "ltr" : "rtl"}
                      disabled={busy}
                      options={CURRENCIES.filter((item) => !currencies.includes(item.code)).map(
                        (item) => ({
                          value: item.code,
                          label: (metalOf(item.code) ? "" : item.code + " · ") +
                            getCurrencyNameForLocale(item.code, lang),
                        }),
                      )}
                      onValueChange={setNewCurrency}
                    />
                  </label>
                  <p>{c.currencyHelp}</p>
                  <Button
                    type="submit"
                    variant="brand"
                    size="sm"
                    disabled={unavailable || !/^[A-Z]{3}$/.test(newCurrency)}
                  >
                    {c.addCurrency}
                  </Button>
                </form>
              )}
              {invitation && webInvitationState(tab!) !== "declined" && (
                <InvitationLink url={invitation} />
              )}
            </details>
          )}
        </>
      )}
    </section>
  );
}

// Correct only the stock in the recording book. The agreed amount, note
// and evidence on the shared entry are never edited by this form.
function SharedStockDialog({
  entry,
  currency,
  ledger,
  person,
  direction,
  keeps,
  online,
  onClose,
}: {
  entry: WebTabEntry;
  currency: string;
  ledger: WebLedger;
  person: string;
  direction: "in" | "out";
  keeps: boolean;
  online: boolean;
  onClose: (saved: boolean) => void;
}) {
  const { lang } = useI18n();
  const c = workspaceCopy[lang],
    t = inventoryCopy[lang];
  const vaultID = ledger.vault_id;
  const session = useRef(getWebSession()).current;
  const dialog = useRef<HTMLDialogElement>(null);
  const [busy, setBusy] = useState(false);
  const [retry, setRetry] = useState<InventoryChange | null>(null);
  const [error, setError] = useState("");
  const source = { kind: "shared" as const, entryID: entry.id };
  const stock = useStockPicker({
    vaultID,
    source,
    direction,
    currency,
    amount: entry.amount,
    setAmount: () => {},
    disabled: busy || !!retry || !online,
  });
  const change = stock.link(localDateValue(entry.occurred_at_ms));
  const disabled =
    busy || !online || !session || (!retry && (!stock.changed || !change || stock.invalid));
  useEffect(() => {
    const el = dialog.current!;
    el.showModal();
    return () => el.close();
  }, []);
  async function submit(e: FormEvent) {
    e.preventDefault();
    if (disabled || !session) return;
    setBusy(true);
    try {
      const draft = retry ?? inventoryChange(change!, entry.id, change!.base_revision);
      if (keeps) {
        const base = change!.base_mutation;
        const place = { session, ledger, signal: new AbortController().signal };
        await saveStock(place, draft, base ? { mutation_id: base } : null, person);
      } else await saveTallyStock(session, vaultID, draft);
      onClose(true);
    } catch (cause) {
      const kept = notKept(cause, lang);
      if (kept) return setError(kept);
      const again = cause instanceof WebStockError && cause.retryable;
      setRetry(again ? cause.change : null);
      setError(again ? t.partial : t.failedLink);
    } finally {
      setBusy(false);
    }
  }
  return (
    <dialog
      ref={dialog}
      className="workspace-dialog inventory-dialog"
      aria-label={t.title}
      onCancel={(event) => {
        event.preventDefault();
        if (!busy) onClose(false);
      }}
    >
      <form onSubmit={submit}>
        <div className="workspace-dialog-heading">
          <h2>{t.title}</h2>
          <button
            type="button"
            className="workspace-icon-button"
            aria-label={c.close}
            disabled={busy}
            onClick={() => onClose(false)}
          >
            <Icon name="close" />
          </button>
        </div>
        <div className="inventory-current">
          <span>{direction === "out" ? c.gave : c.received}</span>
          <bdi dir="ltr">
            {entry.amount} {metalUnitLabel(currency)}
          </bdi>
        </div>
        {stock.picker}
        {error && (
          <p role="alert" className="workspace-form-error">
            {error}
          </p>
        )}
        <div className="workspace-dialog-footer">
          <button
            className="workspace-button"
            type="button"
            disabled={busy}
            onClick={() => onClose(false)}
          >
            {c.close}
          </button>
          <button className="workspace-button primary" type="submit" disabled={disabled}>
            {busy ? c.saving : retry ? c.retry : c.save}
          </button>
        </div>
      </form>
    </dialog>
  );
}
function SharedEntryForm({
  vaultID,
  person,
  tab,
  type,
  label,
  busy,
  keeps,
  online,
  onSave,
  onCancel,
}: {
  vaultID: string;
  person: string;
  tab: WebTab;
  type: "debt" | "payment";
  label: string;
  busy: boolean;
  /** This browser stores the tally first, together with its products. */
  keeps: boolean;
  online: boolean;
  onSave: (
    request: WebTabAppend,
    goods: TallyStock | undefined,
    upload: (entryID: string) => Promise<boolean>,
    confirmed: boolean,
  ) => Promise<void>;
  onCancel: (uncertain: boolean) => void;
}) {
  const { lang } = useI18n();
  const c = sharedTalliesCopy[lang];
  const id = useId();
  const [amount, setAmount] = useState("");
  const [note, setNote] = useState("");
  const [method, setMethod] = useState<ReceiptMethod | null>(null);
  const openedAt = useRef(Date.now());
  const [occurred, setOccurred] = useState(() => defaultDateTime(openedAt.current));
  const gold = useContext(WebProAccess) === "active";
  const [error, setError] = useState("");
  const [uncertain, setUncertain] = useState(false);
  const media = useMediaDrafts(vaultID, "shared");
  const [confirmed, setConfirmed] = useState(false);
  const session = useRef(getWebSession()).current;
  const t = inventoryCopy[lang];
  const stock = useStockPicker({
    vaultID,
    source: { kind: "shared" },
    currency: tab.currency,
    direction: type === "debt" ? "out" : "in",
    amount,
    setAmount,
    disabled: busy || uncertain || confirmed,
    autoSaleRate: type === "debt" && occurred.startsWith(`${localDateValue()}T`),
  });
  const link = useRef<InventoryChange | null>(null);
  const goods = useRef<TallyStock | undefined>(undefined);
  const [linkError, setLinkError] = useState<"partial" | "failedLink" | null>(null);
  const request = useRef<Parameters<typeof onSave>[0] | null>(null);
  const submitting = useRef(false);
  const dialog = useRef<HTMLDialogElement>(null);
  useLayoutEffect(() => {
    const element = dialog.current;
    element?.showModal();
    element?.querySelector<HTMLInputElement>("input")?.focus();
    return () => element?.close();
  }, []);
  function dismiss() {
    if (!submitting.current && !busy) onCancel(uncertain);
  }
  async function submit(event: FormEvent) {
    event.preventDefault();
    if (submitting.current || busy || media.busy || media.needsPro || !online) return;
    setError("");
    if (!request.current) {
      if (stock.invalid) {
        setError(t.invalid);
        return;
      }
      // The file itself stays with this page, so it cannot wait in the outbox.
      if (media.drafts.length && keeps && (!navigator.onLine || outboxStopped())) {
        setError(unsentCopy[lang].media);
        return;
      }
      const normalized = amountInput(amount);
      if (!normalized) {
        setError(c.invalidAmount);
        return;
      }
      const [chosenDate, chosenTime] = occurred.split("T");
      const stamp = entryTimestamp(chosenDate, openedAt.current, undefined, chosenTime);
      if (stamp === null) {
        setError(c.invalidDate);
        return;
      }
      const receiptMethod = receiptForTally(type, tab.currency, !!stock.lines.length, method);
      request.current = {
        id: crypto.randomUUID(),
        direction: sharedDirectionFor(tab.you, type),
        ...(receiptMethod ? { receipt_method: receiptMethod } : {}),
        amount: normalized,
        note: note.trim() || null,
        occurred_at_ms: stamp,
      };
      const inventory = stock.link(chosenDate);
      goods.current = inventory;
      link.current =
        inventory && !keeps ? inventoryChange(inventory, request.current.id, 0) : null;
    }
    submitting.current = true;
    try {
      await onSave(
        request.current,
        goods.current,
        async (entryID) => {
          setConfirmed(true);
          setUncertain(false);
          if (link.current) {
            try {
              if (!session) throw new Error("Session changed");
              await saveTallyStock(session, vaultID, link.current);
              link.current = null;
              setLinkError(null);
            } catch (cause) {
              if (cause instanceof WebStockError && !cause.retryable) {
                link.current = null;
                setLinkError("failedLink");
              } else setLinkError("partial");
              return false;
            }
          }
          return !media.drafts.length || (await media.upload(entryID));
        },
        confirmed,
      );
    } catch (cause) {
      if (cause instanceof WebStockError) {
        // The tally itself was saved, and nobody should record it again.
        setConfirmed(true);
        return setLinkError("failedLink");
      }
      const waiting = !keeps && uncertainResult(cause);
      setUncertain(waiting);
      if (!waiting) request.current = null;
      setError(failureMessage(cause, c, lang));
    } finally {
      submitting.current = false;
    }
  }
  return (
    <dialog
      ref={dialog}
      className="workspace-dialog"
      data-editor="entry"
      data-keep={uncertain || confirmed}
      aria-labelledby={`${id}-title`}
      onCancel={(event) => {
        event.preventDefault();
        dismiss();
      }}
    >
      <form onSubmit={submit}>
        <div className="workspace-dialog-heading">
          <div>
            <h2 id={`${id}-title`}>{label}</h2>
            <p className="workspace-dialog-person">
              <bdi dir="auto">{person}</bdi>
            </p>
          </div>
          <button
            type="button"
            className="workspace-icon-button"
            aria-label={media.c.close}
            disabled={busy}
            onClick={dismiss}
          >
            <Icon name="close" />
          </button>
        </div>
        <fieldset disabled={busy || uncertain || confirmed}>
          <label className="workspace-entry-amount">
            <AmountLabel currency={metalUnitLabel(tab.currency)}>{c.amount}</AmountLabel>
            <input
              inputMode="decimal"
              dir="ltr"
              placeholder="0.00"
              maxLength={16}
              autoComplete="off"
              required
              value={amount}
              onChange={(event) => stock.manualAmount(event.target.value)}
            />
          </label>
          {gold && (
            <MetalWeight
              key={tab.currency}
              code={tab.currency}
              amount={amount}
              disabled={busy || uncertain || confirmed}
              onApply={stock.manualAmount}
            />
          )}
          {canClassifyReceipt(type, tab.currency, !!stock.lines.length) && (
            <ReceiptMethodPicker
              value={method}
              onChange={setMethod}
              disabled={busy || uncertain || confirmed}
            />
          )}
          {stock.picker}
          <DateTimeField
            required
            min="1970-01-01"
            max={localDateValue()}
            value={occurred}
            onChange={setOccurred}
          />
          <label>
            {c.note}
            <textarea
              value={note}
              rows={2}
              maxLength={500}
              onChange={(event) => setNote(event.target.value)}
            />
          </label>
        </fieldset>
        <div className="shared-form-media">
          <MediaPicker media={media} disabled={busy || uncertain} retryOnly={confirmed} />
        </div>
        {confirmed && !busy && (
          <p role="status" className="workspace-dialog-description">
            {linkError ? t[linkError] : media.c.savedPartial}
          </p>
        )}
        {uncertain && (
          <p role="status" className="workspace-dialog-description">
            {c.uncertain}
          </p>
        )}
        {error && (
          <p role="alert" className="workspace-form-error">
            {error}
          </p>
        )}
        <div className="workspace-dialog-footer">
          <Button type="button" disabled={busy} onClick={dismiss}>
            {confirmed || uncertain ? media.c.close : c.cancel}
          </Button>
          <Button
            type="submit"
            variant="brand"
            disabled={
              busy ||
              media.busy ||
              media.needsPro ||
              !online ||
              (linkError === "failedLink" && !media.drafts.length)
            }
          >
            {busy
              ? c.saving
              : confirmed
                ? linkError === "partial"
                  ? c.retry
                  : media.c.retry
                : uncertain
                  ? c.retry
                  : c.save}
          </Button>
        </div>
      </form>
    </dialog>
  );
}

function SharedActionDialog({
  action,
  busy,
  disabled,
  error,
  onCancel,
  onConfirm,
}: {
  action: AccountAction;
  busy: boolean;
  disabled: boolean;
  error: string;
  onCancel: () => void;
  onConfirm: () => void;
}) {
  const { lang } = useI18n();
  const c = sharedTalliesCopy[lang];
  const close = workspaceCopy[lang].close;
  const id = useId();
  const dialog = useRef<HTMLDialogElement>(null);
  useLayoutEffect(() => {
    const element = dialog.current;
    element?.showModal();
    return () => element?.close();
  }, []);
  const text = {
    settle: { title: c.settle, confirm: c.settle, help: c.settleHelp },
    close: { title: c.close, confirm: c.confirmClose, help: c.closeHelp },
  }[action];
  return (
    <dialog
      ref={dialog}
      className="workspace-dialog"
      aria-labelledby={`${id}-title`}
      onCancel={(event) => {
        event.preventDefault();
        if (!busy) onCancel();
      }}
    >
      <form
        onSubmit={(event) => {
          event.preventDefault();
          onConfirm();
        }}
      >
        <div className="workspace-dialog-heading">
          <h2 id={`${id}-title`}>{text.title}</h2>
          <button
            type="button"
            className="workspace-icon-button"
            aria-label={close}
            disabled={busy}
            onClick={onCancel}
          >
            <Icon name="close" />
          </button>
        </div>
        <p className="workspace-dialog-description">{text.help}</p>
        {error && (
          <p role="alert" className="workspace-form-error">
            {error}
          </p>
        )}
        <div className="workspace-dialog-footer">
          <Button type="button" disabled={busy} onClick={onCancel}>
            {c.cancel}
          </Button>
          <Button
            type="submit"
            variant={action === "settle" ? "brand" : "destructive"}
            disabled={disabled}
          >
            {busy ? c.saving : text.confirm}
          </Button>
        </div>
      </form>
    </dialog>
  );
}

/** What was written before the account was shared. It stays as it is, and a correction
 *  goes into the shared account. */
function PrivateHistory({
  opened,
  ledger,
  person,
  currency,
  places,
  roads,
  onCorrect,
  onSettled,
}: {
  opened?: string;
  ledger: WebLedger;
  person: WebPerson;
  currency: string;
  places: TallyPlaces;
  roads: TallyRoads;
  onCorrect: (entry: WebEntry, draft: SharedDraft, request: string) => Promise<void>;
  onSettled: (saved: boolean) => void;
}) {
  const { lang } = useI18n();
  const c = sharedTalliesCopy[lang];
  const entries = useMemo(
    () =>
      (ledger.shared_private_entries ?? []).filter(
        (entry) =>
          entry.relationship_id === person.relationship_id &&
          entry.currency === currency &&
          !entry.is_deleted,
      ),
    [ledger, person.relationship_id, currency],
  );
  const [open, setOpen] = useState(!!opened);
  useEffect(() => {
    if (opened) showTally(opened);
  }, [opened]);
  const media = useMediaHistory(
    ledger.vault_id,
    "private",
    useMemo(() => entries.map((row) => row.id), [entries]),
    ledger,
  );
  /** The same correction keeps its id and its time until it is saved. */
  const draft = useRef<{ of: string; id: string; at: number } | null>(null);
  const desk = usePrivateTallies({
    opened,
    ledger,
    person,
    entries,
    known: useKnownFacts({
      ledger,
      kind: "private",
      count: entries.length,
      photos: media.count,
      bills: useMemo(() => entries.some((entry) => entry.bill_balance), [entries]),
    }),
    places,
    left: NOTHING_LEFT,
    // What is owed is told by the shared account, and this is only a part of it.
    balanceOf: () => null,
    hideTotals: false,
    roads,
    onCorrect: async (entry, { minor, side }, note) => {
      if (draft.current?.of !== entry.id)
        draft.current = { of: entry.id, id: crypto.randomUUID(), at: Date.now() };
      const { id, at } = draft.current;
      await onCorrect(entry, { minor, side, note, occurred: at }, id);
      draft.current = null;
    },
    onSettled,
  });
  const rows = useMemo(
    () => [...desk.rows].sort((a, b) => b.created_at - a.created_at || b.id.localeCompare(a.id)),
    [desk.rows],
  );
  const parts = useMemo<TallyRowParts>(() => {
    const byID = new Map(rows.map((entry) => [entry.id, entry]));
    return {
      note: (id) => {
        const entry = byID.get(id);
        return entry && <EntryNote entry={entry} />;
      },
      tools: (id) => {
        const entry = byID.get(id);
        return (
          <>
            {media.button(id)}
            {entry?.hawala_id && <EditNoteButton entry={entry} />}
          </>
        );
      },
    };
  }, [rows, media.button]);
  if (!rows.length) return null;
  return (
    <details
      className="person-details shared-private-history"
      open={open}
      onToggle={(event) => setOpen(event.currentTarget.open)}
    >
      <summary>
        <Icon name="book" />
        {c.privateHistory}
        <span className="workspace-tally">{rows.length}</span>
        <Icon name="chevron" />
      </summary>
      {media.dialog}
      {desk.dialogs}
      {open && (
        <div className="person-details-content">
          <p className="shared-notice">{c.privateHelp}</p>
          <TallyList>
            {rows.map((entry) => (
              <TallyRow
                key={entry.id}
                {...desk.rowOf(entry)}
                parts={parts}
                disabled={hasPendingWebWrite()}
              />
            ))}
          </TallyList>
        </div>
      )}
    </details>
  );
}
const NOTHING_LEFT: ReadonlyMap<string, number> = new Map();

function InvitationLink({ url }: { url: string }) {
  const { lang } = useI18n();
  const c = sharedTalliesCopy[lang];
  const toast = useToast();
  const id = useId();
  return (
    <div className="shared-invitation">
      <label htmlFor={id}>{c.invite}</label>
      <Input
        id={id}
        readOnly
        value={url}
        dir="ltr"
        onFocus={(event) => event.currentTarget.select()}
      />
      <p>{c.linkHelp}</p>
      <Button
        type="button"
        variant="outline"
        size="sm"
        onClick={() => {
          void navigator.clipboard
            .writeText(url)
            .then(() => toast.push(c.copied, "success"))
            .catch(() => {});
        }}
      >
        {c.copy}
      </Button>
    </div>
  );
}

export function SharedAccountStart({
  ledger,
  person,
  online,
  onChanged,
  onInvitationCancelled,
}: Pick<Props, "ledger" | "person" | "online" | "onChanged" | "onInvitationCancelled">) {
  const { lang } = useI18n();
  const c = sharedTalliesCopy[lang];
  const { takeBackInvite, inviteTaken } = editCopy[lang];
  const toast = useToast();
  const id = useId();
  const [open, setOpen] = useState(false);
  const [mode, setMode] = useState<WebTabRecordingMode>("notify_one_way");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [uncertain, setUncertain] = useState(false);
  const [invitation, setInvitation] = useState<{ url: string; tab?: WebTab } | null>(null);
  const [cancellationUncertain, setCancellationUncertain] = useState(false);
  const request = useRef<WebTabGroupDraft | null>(null);
  const controller = useRef<AbortController | null>(null);
  const identity = useRef(getWebSession());
  const mounted = useRef(true);
  const working = useRef(false);
  const mutationActive = sharedContactActive(ledger, person);
  const canStart = sharedAccountCanStart(person);
  const createdBindings = request.current
    ? (person.shared?.tabs.filter((tab) => tab.group_id === request.current?.request_id) ?? [])
    : [];
  const createdGroupEnded =
    createdBindings.length > 0 &&
    createdBindings.every((tab) => tab.closed_at_ms != null || !tab.unjoined_invitation);
  useEffect(() => {
    if (!createdGroupEnded) return;
    request.current = null;
    setInvitation(null);
    setUncertain(false);
    setCancellationUncertain(false);
    setOpen(false);
  }, [createdGroupEnded]);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      controller.current?.abort();
    };
  }, []);
  async function create(event: FormEvent) {
    event.preventDefault();
    if (
      !online ||
      !mutationActive ||
      (!canStart && !request.current) ||
      working.current ||
      !isSameWebSession(getWebSession(), identity.current)
    )
      return;
    working.current = true;
    setBusy(true);
    setError("");
    request.current ??= newWebTabGroupDraft(getWebSession()?.user.name || "", mode);
    const abort = new AbortController();
    controller.current = abort;
    try {
      const result = await createWebTabGroup(ledger, person, request.current, abort.signal);
      if (
        !mounted.current ||
        abort.signal.aborted ||
        !isSameWebSession(getWebSession(), identity.current)
      )
        return;
      if (result.invite_url)
        setInvitation({
          url: result.invite_url,
          tab: result.tabs.find((item) => canCancelWebInvitation(item.tab))?.tab,
        });
      setUncertain(false);
      toast.push(c.saved, "success");
      await onChanged().catch(() => {});
    } catch (cause) {
      if (mounted.current && !abort.signal.aborted) {
        const waiting = uncertainResult(cause);
        setUncertain(waiting);
        if (!waiting) request.current = null;
        setError(failureMessage(cause, c, lang));
      }
    } finally {
      working.current = false;
      if (mounted.current) setBusy(false);
    }
  }
  async function keepPrivate(tab?: WebTab) {
    const draft = request.current;
    if (
      !online ||
      !mutationActive ||
      working.current ||
      (tab ? invitation?.tab !== tab : !draft || !uncertain) ||
      createdGroupEnded ||
      !isSameWebSession(getWebSession(), identity.current)
    )
      return;
    working.current = true;
    setBusy(true);
    setError("");
    const abort = new AbortController();
    controller.current = abort;
    const current = () =>
      mounted.current &&
      !abort.signal.aborted &&
      isSameWebSession(getWebSession(), identity.current);
    function clear() {
      request.current = null;
      setInvitation(null);
      setOpen(false);
      setUncertain(false);
      setCancellationUncertain(false);
    }
    try {
      if (tab) await cancelWebInvitation(tab, abort.signal);
      else if (draft) await cancelWebInvitationDraft(ledger, person, draft, abort.signal);
      if (!current()) return;
      clear();
      onInvitationCancelled?.();
      toast.push(inviteTaken, "success");
      await onChanged().catch(() => {});
    } catch (cause) {
      if (!current()) return;
      if (cause instanceof WebApiError && cause.code === "invitation_already_joined") {
        clear();
        toast.push(c.alreadyJoined, "error");
        await onChanged().catch(() => {});
      } else {
        setCancellationUncertain(uncertainResult(cause));
        setError(
          !tab && cause instanceof WebApiError && cause.status === 404
            ? c.invitationUnconfirmed
            : failureMessage(cause, c, lang),
        );
        await onChanged().catch(() => {});
      }
    } finally {
      working.current = false;
      if (current()) setBusy(false);
    }
  }
  if (createdGroupEnded || (!canStart && !invitation && !request.current)) return null;
  if (invitation)
    return (
      <div className="shared-account-start">
        {!cancellationUncertain && <InvitationLink url={invitation.url} />}
        {invitation.tab && (
          <div className="shared-actions">
            <Button
              type="button"
              size="sm"
              variant="outline"
              disabled={!online || !mutationActive || busy}
              onClick={() => {
                if (invitation.tab) void keepPrivate(invitation.tab);
              }}
            >
              {takeBackInvite}
            </Button>
          </div>
        )}
        {error && (
          <p className="shared-error" role="alert">
            {error}
          </p>
        )}
      </div>
    );
  return (
    <div className="shared-account-start">
      {!open ? (
        <Button
          type="button"
          variant="outline"
          disabled={!online || !mutationActive}
          onClick={() => setOpen(true)}
        >
          {c.start}
        </Button>
      ) : (
        <form className="shared-entry-form" onSubmit={create}>
          <h3>{c.start}</h3>
          <p>{c.startHelp}</p>
          <label htmlFor={id}>{c.mode}</label>
          <SelectField
            id={id}
            dir={lang === "en" ? "ltr" : "rtl"}
            value={mode}
            disabled={busy || uncertain || !mutationActive}
            options={(["notify_one_way", "notify", "review"] as const).map((value) => ({
              value,
              label: c[value],
            }))}
            onValueChange={(value) => setMode(value as WebTabRecordingMode)}
          />
          <p>
            {mode === "review" ? c.reviewHelp : mode === "notify" ? c.notifyHelp : c.oneWayHelp}
          </p>
          {uncertain && <p role="status">{c.invitationUnconfirmed}</p>}
          {error && (
            <p className="shared-error" role="alert">
              {error}
            </p>
          )}
          <div className="shared-actions">
            <Button
              type="submit"
              variant="brand"
              disabled={!online || busy || !mutationActive}
            >
              {busy ? c.creating : uncertain ? c.retry : c.create}
            </Button>
            {uncertain ? (
              <Button
                type="button"
                variant="outline"
                disabled={!online || !mutationActive || busy}
                onClick={() => void keepPrivate()}
              >
                {takeBackInvite}
              </Button>
            ) : (
              <Button type="button" variant="ghost" disabled={busy} onClick={() => setOpen(false)}>
                {c.cancel}
              </Button>
            )}
          </div>
        </form>
      )}
    </div>
  );
}
