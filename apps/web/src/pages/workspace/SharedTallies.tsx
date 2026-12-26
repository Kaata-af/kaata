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
import { MetalWeight } from "./MetalWeight";
import { isMetal, metalUnitLabel } from "../../lib/mobile-domain";
import { GoldLink, refreshWebProDisplays, WebProAccess } from "./WebPro";
import { SelectField } from "../../components/ui/select-field";
import { useToast } from "../../components/Toast";
import { useI18n, type Lang } from "../../lib/i18n";
import { useWebEntryLabels } from "../../lib/web-entry-action-labels";
import { MediaPicker, useMediaDrafts, useMediaHistory } from "./TallyMedia";
import { getWebSession, isSameWebSession, WebApiError } from "../../lib/web-auth";
import type { WebEntry, WebLedger, WebPerson } from "../../lib/web-ledger";
import { WebStockError, saveTallyStock, hasPendingWebWrite } from "../../lib/web-ledger";
import { forgetTabCopies, keepTabCopies, readTabCopies } from "../../lib/web-copies";
import { inventoryChange, type InventoryChange, type TallyStock } from "../../lib/web-inventory";
import { WebLedgerError } from "../../lib/web-ledger-protocol";
import { outboxStopped, waitsForLimit } from "../../lib/web-outbox";
import { keepsRecords, saveStock } from "../../lib/web-record-saves";
import {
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
import { EditNoteButton, EntryNote, HawalaHistoryAccess, type TransferPeers } from "./EntryNote";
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
import { UnsentMark, UnsentRows, useOutbox } from "./UnsentWork";
import {
  sharedDirectionFor,
  sharedAccountCanStart,
  sharedContactActive,
  sharedDueOfferEntry,
  sharedEntryActions,
  sharedHistoryCSV,
  sharedPeriodCanSettle,
  sharedPeriodHistory,
} from "./shared-tallies-model";
import "./EntryHistory.css";
import "./SharedTallies.css";

type Props = {
  ledger: WebLedger;
  ledgerRefreshing?: boolean;
  person: WebPerson;
  /** The server answers. Settling, sharing and closing need it. */
  online: boolean;
  /** A tally, or an answer to one, can be saved now, here or on the server. */
  canRecord: boolean;
  onChanged: () => Promise<void>;
  onSettled?: () => Promise<void>;
  onInvitationCancelled?: () => void;
  refreshKey?: number;
  onPrivateEdit?: (entry: WebEntry) => void;
  peers?: TransferPeers;
  onPrivateDelete?: (entry: WebEntry) => void;
  onPendingChange?: (pending: boolean) => void;
};
type ReviewAction =
  | { kind: "dispute"; entry: WebTabEntry }
  | { kind: "void"; entry: WebTabEntry }
  | { kind: "settle" }
  | { kind: "close" };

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
function partyName(tab: WebTab, role: "a" | "b", c: SharedTalliesCopy) {
  return (
    tab.parties[role]?.account_name ||
    tab.parties[role]?.label ||
    (tab.you === role ? c.you : c.other)
  );
}

export function SharedTallies({
  ledger,
  ledgerRefreshing,
  person,
  online,
  canRecord,
  onChanged,
  onSettled,
  onInvitationCancelled,
  refreshKey,
  onPrivateEdit,
  peers,
  onPrivateDelete,
  onPendingChange,
}: Props) {
  const { lang } = useI18n();
  const hawalaHistory = useContext(HawalaHistoryAccess);
  const showInventory = useContext(InventoryModuleVisible);
  const gold = useContext(WebProAccess) === "active";
  const c = sharedTalliesCopy[lang];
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
  const [currency, setCurrency] = useState(ledger.default_entry_currency);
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
  const [action, setAction] = useState<ReviewAction | null>(null);
  const [reason, setReason] = useState("");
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
  const currencies = [...new Set(periods.map((item) => item.tab.currency))];
  const selectedCurrency = currencies.includes(currency) ? currency : currencies[0];
  const choices = periods.filter((item) => item.tab.currency === selectedCurrency);
  const selected =
    choices.find((item) => item.tab.id === periodID) ??
    [...choices].reverse().find((item) => item.tab.closed_at_ms == null) ??
    choices.at(-1);
  const tab = selected?.tab;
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
  /** An answer to an opening balance is a part of joining, so it cannot wait. */
  const waits = (entry: WebTabEntry) => keeps && latest && entry.kind !== "opening";
  // Without a connection the last copy is no error.
  const noCopy = readError === "network" && keeps && !loading && !known.length;
  const failed = !!readError && !noCopy && !(readError === "network" && keeps);
  const date = (stamp: number) => eventTime(stamp, lang);

  async function refreshAfterCancellation() {
    const before = version.current;
    // The ledger response switches an unused invitation back to the private
    // pane. Let it do so before fetching every old shared period again.
    await input.current.onChanged().catch(() => {});
    if (current() && version.current === before) await reload();
  }

  // `work` may answer with other words for what was saved.
  async function mutate(
    work: (signal: AbortSignal) => Promise<unknown>,
    action?: "cancel" | "settle" | "kept",
  ) {
    const kept = action === "kept";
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
        cancelling ? c.inviteCancelled : typeof message === "string" ? message : c.saved,
        "success",
      );
      setAction(null);
      setReason("");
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
  const run = (work: (signal: AbortSignal) => Promise<unknown>, action?: "settle" | "kept") => {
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
  function answer(entry: WebTabEntry, kind: "accept" | "dispute" | "void") {
    const { id, rev, direction, amount, status } = entry;
    const row = { id, rev, direction, amount, status };
    const change =
      kind === "dispute" ? { kind, entry: row, reason: reason.trim() } : { kind, entry: row };
    const keep = waits(entry);
    run((signal) => save(change, signal, keep), keep ? "kept" : undefined);
  }

  const scopeBalance = latest
    ? person.shared?.balances.find((item) => item.currency === selectedCurrency)
    : undefined;
  const financial = scopeBalance?.recorded ?? tab?.recorded_balance?.[tab.you] ?? "0";
  const confirmed = scopeBalance?.confirmed ?? tab?.confirmed_balance?.[tab.you] ?? "0";
  const pending = scopeBalance?.pending ?? tab?.pending_balance?.[tab.you] ?? "0";
  const cards = [
    { title: c.recorded, help: c.recordedHelp, value: financial },
    { title: c.confirmed, help: c.confirmedHelp, value: confirmed },
    { title: c.pending, help: c.pendingHelp, value: pending },
  ];
  const throughSeq = Math.max(0, ...(selected?.settlements ?? []).map((item) => item.through_seq));
  const history = selected ? sharedPeriodHistory(selected) : [];
  const media = useMediaHistory(
    ledger.vault_id,
    "shared",
    (selected?.entries ?? [])
      .filter((row) => row.kind === "entry" && !row.voided_by_entry_id && row.rev > 0)
      .map((row) => row.id),
    selected,
  );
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
              {c.cancelInvite}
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
          {access?.append && tab!.closed_at_ms == null && !gold && isMetal(tab!.currency) ? (
            <GoldLink />
          ) : access?.append && tab!.closed_at_ms == null ? (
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
                (keeps ? canRecord : online && !loading && !readError) &&
                mutationActive &&
                (gold || !isMetal(tab!.currency))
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
                  setAction({ kind: "settle" });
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
              tab={tab!}
              busy={busy}
              disabled={"entry" in action && waits(action.entry) ? blocked : unavailable}
              error={error}
              reason={reason}
              onReason={setReason}
              onCancel={() => {
                setAction(null);
                setReason("");
                setError("");
              }}
              onConfirm={() => {
                if ("entry" in action) return answer(action.entry, action.kind);
                if (unavailable) return;
                if (action.kind === "settle")
                  run((signal) => settleWebTab(tab!, settlementID.current!, signal), "settle");
                else run((signal) => closeWebSharedAccount(tab!, signal));
              }}
            />
          )}
          <div className="entry-history shared-history">
            <ol className="entry-history-list entry-history-records">
              {history.length === 0 && <li className="entry-history-empty">{c.empty}</li>}
              {history.map((item) => {
                if (item.kind === "settlement")
                  return (
                    <li key={`settlement:${item.settlement.id}`} className="shared-settlement">
                      <span>{c.settled}</span>
                      <time>{date(item.settlement.settled_at_ms)}</time>
                      {item.settlement.actor_name && <small>{item.settlement.actor_name}</small>}
                    </li>
                  );
                const entry = item.entry;
                const cancelled = entry.kind === "void" || entry.voided_by_entry_id != null;
                const gave = (entry.direction === "a_to_b" ? "a" : "b") === tab!.you;
                // The other side cannot see it yet, so it is not under review either.
                const mine = entry.rev === 0 && unsent.has(entry.id);
                const locked = (waits(entry) ? blocked : unavailable) || !!entryType || !!action;
                const status = cancelled
                  ? c.voided
                  : mine
                    ? unsentCopy[lang].notSent
                    : entry.status === "pending"
                      ? c.pendingStatus
                      : entry.status === "accepted"
                        ? c.accepted
                        : entry.status === "recorded"
                          ? c.recordedStatus
                          : c.disputed;
                const { review: canReview, void: canVoid } = sharedEntryActions(
                  tab!,
                  entry,
                  throughSeq,
                );
                const canStock =
                  showInventory &&
                  gold &&
                  !cancelled &&
                  entry.kind === "entry" &&
                  entry.created_by === tab!.you &&
                  tab!.closed_at_ms == null &&
                  entry.seq > throughSeq &&
                  ["owner", "editor", "manager"].includes(ledger.role);
                return (
                  <li
                    key={entry.id}
                    className={`entry-history-row shared-entry ${cancelled ? "is-cancelled" : ""}`}
                  >
                    <span
                      className={`entry-history-direction ${gave ? "is-given" : "is-received"}`}
                      aria-hidden="true"
                    >
                      <Icon name={gave ? "up" : "down"} />
                    </span>
                    <strong className="entry-history-title">
                      {entry.kind === "opening"
                        ? entry.status === "pending"
                          ? c.proposal
                          : c.opening
                        : entry.kind === "void"
                          ? c.void
                          : gave
                            ? c.gave
                            : c.received}
                    </strong>
                    <time dateTime={new Date(entry.occurred_at_ms).toISOString()}>
                      {date(entry.occurred_at_ms)}
                    </time>
                    <strong className={`entry-history-amount ${gave ? "is-given" : "is-received"}`}>
                      <bdi dir="ltr">
                        {money(minorUnits(entry.amount))}{" "}
                        <small>{metalUnitLabel(tab!.currency)}</small>
                      </bdi>
                    </strong>
                    <div className="entry-history-tools">
                      <span
                        className="shared-status"
                        data-status={cancelled ? "void" : mine ? "unsent" : entry.status}
                      >
                        {status}
                      </span>
                      {!mine && <UnsentMark id={entry.id} />}
                      {entry.rev > 0 && media.button(entry.id)}
                    </div>
                    <div className="entry-history-note">
                      {entry.note && <p dir="auto">{entry.note}</p>}
                      <p className="shared-entry-evidence">
                        {c.by} · {entry.author_name || partyName(tab!, entry.created_by, c)}
                        {entry.author_member_role ? ` · ${entry.author_member_role}` : ""}
                      </p>
                      {entry.reviewer_name && (
                        <p className="shared-entry-evidence">
                          {c.reviewedBy} · {entry.reviewer_name}
                          {entry.reviewer_member_role ? ` · ${entry.reviewer_member_role}` : ""}
                        </p>
                      )}
                      {entry.dispute_reason && <p dir="auto">{entry.dispute_reason}</p>}
                    </div>
                    {(canReview || canVoid || canStock) && (
                      <div className="shared-actions shared-entry-actions">
                        {canReview && (
                          <>
                            <Button
                              type="button"
                              size="sm"
                              variant="brand"
                              disabled={locked}
                              onClick={() => answer(entry, "accept")}
                            >
                              {c.accept}
                            </Button>
                            <Button
                              type="button"
                              size="sm"
                              variant="outline"
                              disabled={locked}
                              onClick={() => {
                                setAction({ kind: "dispute", entry });
                                setError("");
                              }}
                            >
                              {c.dispute}
                            </Button>
                          </>
                        )}
                        {canVoid && (
                          <Button
                            type="button"
                            size="sm"
                            variant="ghost"
                            disabled={locked}
                            onClick={() => {
                              setAction({ kind: "void", entry });
                              setError("");
                            }}
                          >
                            {c.withdraw}
                          </Button>
                        )}
                        {canStock && (
                          <Button
                            type="button"
                            variant="ghost"
                            size="sm"
                            disabled={locked}
                            onClick={() => setEditingStock(entry.id)}
                          >
                            <Icon name="inventory" /> {inventoryCopy[lang].title}
                          </Button>
                        )}
                        {canStock && editingStock === entry.id && (
                          <SharedStockDialog
                            key={entry.id}
                            entry={entry}
                            currency={tab!.currency}
                            ledger={ledger}
                            person={person.name}
                            direction={gave ? "out" : "in"}
                            keeps={keeps}
                            online={keeps ? canRecord : online}
                            onClose={(saved) => {
                              setEditingStock("");
                              onPendingChange?.(hasPendingWebWrite());
                              if (saved) toast.push(c.saved, "success");
                            }}
                          />
                        )}
                      </div>
                    )}
                  </li>
                );
              })}
            </ol>
          </div>
          <PrivateHistory
            peers={peers}
            ledger={ledger}
            person={person}
            currency={selectedCurrency}
            disabled={blocked || !!entryType || !!action}
            onEdit={onPrivateEdit}
            onDelete={onPrivateDelete}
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
                      setAction({ kind: "close" });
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
                    if (!gold && isMetal(newCurrency)) return;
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
                      options={CURRENCIES.filter(
                        (item) => !currencies.includes(item.code) && (gold || !isMetal(item.code)),
                      ).map((item) => ({
                        value: item.code,
                        label: `${item.code} · ${getCurrencyNameForLocale(item.code, lang)}`,
                      }))}
                      onValueChange={setNewCurrency}
                    />
                  </label>
                  <p>{c.currencyHelp}</p>
                  <Button
                    type="submit"
                    variant="brand"
                    size="sm"
                    disabled={
                      unavailable ||
                      !/^[A-Z]{3}$/.test(newCurrency) ||
                      (!gold && isMetal(newCurrency))
                    }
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
          <label>
            {c.date}
            <input
              type="datetime-local"
              dir="ltr"
              required
              value={occurred}
              onChange={(event) => setOccurred(event.target.value)}
            />
          </label>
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
  tab,
  busy,
  disabled,
  error,
  reason,
  onReason,
  onCancel,
  onConfirm,
}: {
  action: ReviewAction;
  tab: WebTab;
  busy: boolean;
  disabled: boolean;
  error: string;
  reason: string;
  onReason: (reason: string) => void;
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
    element?.querySelector<HTMLInputElement>("input")?.focus();
    return () => element?.close();
  }, []);
  const text = {
    dispute: { title: c.confirmDispute, confirm: c.confirmDispute },
    void: { title: c.confirmWithdraw, confirm: c.withdraw, help: c.withdrawHelp },
    settle: { title: c.settle, confirm: c.settle, help: c.settleHelp },
    close: { title: c.close, confirm: c.confirmClose, help: c.closeHelp },
  }[action.kind] as { title: string; confirm: string; help?: string };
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
        {text.help && <p className="workspace-dialog-description">{text.help}</p>}
        {"entry" in action && (
          <p className="shared-action-amount">
            <bdi dir="ltr">
              {money(minorUnits(action.entry.amount))} {metalUnitLabel(tab.currency)}
            </bdi>
          </p>
        )}
        {action.kind === "dispute" && (
          <label>
            {c.reason}
            <input
              value={reason}
              disabled={busy}
              maxLength={300}
              onChange={(event) => onReason(event.target.value)}
            />
          </label>
        )}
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
            variant={action.kind === "settle" ? "brand" : "destructive"}
            disabled={disabled}
          >
            {busy ? c.saving : text.confirm}
          </Button>
        </div>
      </form>
    </dialog>
  );
}

function PrivateHistory({
  ledger,
  peers,
  person,
  currency,
  disabled,
  onEdit,
  onDelete,
}: {
  ledger: WebLedger;
  person: WebPerson;
  currency: string;
  peers?: TransferPeers;
  disabled: boolean;
  onEdit?: (entry: WebEntry) => void;
  onDelete?: (entry: WebEntry) => void;
}) {
  const { lang } = useI18n();
  const c = sharedTalliesCopy[lang];
  const rows = (ledger.shared_private_entries ?? [])
    .filter(
      (entry) =>
        entry.relationship_id === person.relationship_id &&
        entry.currency === currency &&
        !entry.is_deleted,
    )
    .sort((a, b) => b.created_at - a.created_at);
  const media = useMediaHistory(
    ledger.vault_id,
    "private",
    rows.map((row) => row.id),
    ledger,
  );
  if (!rows.length) return null;
  return (
    <details className="person-details shared-private-history">
      <summary>
        <Icon name="book" />
        {c.privateHistory}
        <span className="workspace-tally">{rows.length}</span>
        <Icon name="chevron" />
      </summary>
      {media.dialog}
      <div className="person-details-content entry-history">
        <p className="shared-notice">{c.privateHelp}</p>
        <ol className="entry-history-list entry-history-records">
          {rows.map((entry) => {
            const gave = entry.type === "debt";
            return (
              <li key={entry.id} className="entry-history-row">
                <span
                  className={`entry-history-direction ${gave ? "is-given" : "is-received"}`}
                  aria-hidden="true"
                >
                  <Icon name={gave ? "up" : "down"} />
                </span>
                <strong className="entry-history-title">{gave ? c.gave : c.received}</strong>
                <time>{localDateValue(entry.created_at)}</time>
                <div className="entry-history-note">
                  <EntryNote entry={entry} peers={peers} />
                  {(entry.disputed_at != null || entry.settled_at != null) && (
                    <div className="entry-history-tags">
                      {entry.disputed_at != null && (
                        <span className="is-disputed">{c.disputed}</span>
                      )}
                      {entry.settled_at != null && <span>{c.settled}</span>}
                    </div>
                  )}
                </div>
                <strong className={`entry-history-amount ${gave ? "is-given" : "is-received"}`}>
                  <bdi dir="ltr">
                    {money(minorUnits(entry.amount_afn))} <small>{metalUnitLabel(currency)}</small>
                  </bdi>
                </strong>
                <div className="entry-history-tools">
                  {media.button(entry.id)}
                  <EditNoteButton entry={entry} />
                  {!entry.read_only &&
                    !entry.transfer_id &&
                    !entry.hawala_id &&
                    (onEdit || onDelete) && (
                      <div className="entry-history-controls">
                        {onEdit && (
                          <button
                            type="button"
                            className="workspace-icon-button"
                            aria-label={c.edit}
                            title={c.edit}
                            disabled={disabled}
                            onClick={() => onEdit(entry)}
                          >
                            <Icon name="edit" />
                          </button>
                        )}
                        {onDelete && (
                          <button
                            type="button"
                            className="workspace-icon-button"
                            aria-label={c.remove}
                            title={c.remove}
                            disabled={disabled}
                            onClick={() => onDelete(entry)}
                          >
                            <Icon name="trash" />
                          </button>
                        )}
                      </div>
                    )}
                </div>
              </li>
            );
          })}
        </ol>
      </div>
    </details>
  );
}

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
}: Omit<Props, "canRecord">) {
  const { lang } = useI18n();
  const c = sharedTalliesCopy[lang];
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
  const gold = useContext(WebProAccess) === "active";
  const needsGold =
    !gold &&
    (ledger.enabled_currencies.some(isMetal) ||
      ledger.entries.some(
        (row) =>
          row.relationship_id === person.relationship_id &&
          !row.is_deleted &&
          row.disputed_at == null &&
          isMetal(row.currency),
      ) ||
      person.shared?.tabs.some((tab) => isMetal(tab.currency)));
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
      (needsGold && !request.current) ||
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
      toast.push(c.inviteCancelled, "success");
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
              {c.cancelInvite}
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
          {needsGold && <GoldLink />}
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
              disabled={!online || busy || !mutationActive || (needsGold && !request.current)}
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
                {c.cancelInvite}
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
