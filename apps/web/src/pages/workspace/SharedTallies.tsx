import {
  useCallback,
  useContext,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  type FormEvent,
} from "react";
import { Button } from "../../components/ui/button";
import { Input } from "../../components/ui/input";
import { MetalWeight } from "./MetalWeight";
import { isMetal, metalUnitLabel } from "../../lib/mobile-domain";
import { GoldLink, refreshWebProDisplays, WebProAccess } from "./WebPro";
import { SelectField } from "../../components/ui/select-field";
import { useToast } from "../../components/Toast";
import { useI18n } from "../../lib/i18n";
import { useWebEntryLabels } from "../../lib/web-entry-action-labels";
import { MediaPicker, useMediaDrafts, useMediaHistory } from "./TallyMedia";
import { getWebSession, isSameWebSession, WebApiError } from "../../lib/web-auth";
import type { WebEntry, WebLedger, WebPerson } from "../../lib/web-ledger";
import { WebStockError, saveTallyStock, hasPendingWebWrite } from "../../lib/web-ledger";
import { inventoryChange, type InventoryChange } from "../../lib/web-inventory";
import { inventoryCopy } from "./inventory-copy";
import { useStockPicker } from "./StockPicker";
import { ReceiptMethodPicker } from "./ReceiptMethodPicker";
import { workspaceCopy } from "./copy";
import { AmountLabel, Icon } from "./WorkspaceUI";
import { EntryNote, OpenHawala, type TransferPeers } from "./EntryNote";
import {
  CURRENCIES,
  canClassifyReceipt,
  getCurrencyNameForLocale,
  receiptForTally,
  type ReceiptMethod,
} from "../../lib/mobile-domain";
import {
  acceptWebTabEntry,
  appendWebTabEntry,
  canCancelWebInvitation,
  cancelWebInvitation,
  cancelWebInvitationDraft,
  closeWebSharedAccount,
  createWebTabGroup,
  disputeWebTabEntry,
  ensureWebTabCurrency,
  loadWebSharedTabs,
  newWebTabGroupDraft,
  regenerateWebSharedLink,
  settleWebTab,
  voidWebTabEntry,
  webInvitationState,
  type WebTab,
  type WebTabAppend,
  type WebTabEntry,
  type WebTabGroupDraft,
  type WebTabRecordingMode,
  type WebTabResponse,
} from "../../lib/web-tabs";
import {
  amountInput,
  entryTimestamp,
  localDateValue,
  localTimeValue,
  minorUnits,
  money,
} from "./model";
import { sharedTalliesCopy, type SharedTalliesCopy } from "./shared-tallies-copy";
import { SharedDueReminder } from "./SharedDueReminder";
import { BalanceCheck } from "./BalanceCheck";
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
import "./SharedTallies.css";

type Props = {
  ledger: WebLedger;
  ledgerRefreshing?: boolean;
  person: WebPerson;
  online: boolean;
  onChanged: () => Promise<void>;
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

function failureMessage(error: unknown, c: SharedTalliesCopy) {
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
    sign: amount > 0n ? "positive" : amount < 0n ? "negative" : "zero",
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
  onChanged,
  onInvitationCancelled,
  refreshKey,
  onPrivateEdit,
  peers,
  onPrivateDelete,
  onPendingChange,
}: Props) {
  const { lang } = useI18n();
  const openHawala = useContext(OpenHawala);
  const gold = useContext(WebProAccess) === "active";
  const c = sharedTalliesCopy[lang];
  const labels = useWebEntryLabels(lang, c);
  const id = useId();
  const toast = useToast();
  const [periods, setPeriods] = useState<WebTabResponse[]>([]);
  const [currency, setCurrency] = useState(ledger.default_entry_currency);
  const [periodID, setPeriodID] = useState("");
  const [loading, setLoading] = useState(true);
  const [readError, setReadError] = useState(false);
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
    setLoading(true);
    setReadError(false);
    try {
      const next = await loadWebSharedTabs(
        input.current.ledger,
        input.current.person,
        controller.signal,
      );
      if (!controller.signal.aborted && requested === version.current && current())
        setPeriods(next);
    } catch (cause) {
      if (!controller.signal.aborted && requested === version.current && current()) {
        if (cause instanceof WebApiError && [401, 403, 404, 410].includes(cause.status)) {
          setPeriods([]);
        }
        setReadError(true);
      }
    } finally {
      if (!controller.signal.aborted && requested === version.current && current())
        setLoading(false);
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
    setReadError(false);
    try {
      await input.current.onChanged();
      // A parent refresh may already have scheduled the new tab read through
      // refreshKey. A manual refresh never calls back into the parent twice.
      if (current() && version.current === before) await reload();
    } catch {
      if (current() && version.current === before) {
        setReadError(true);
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
  const unavailable = !online || busy || loading || readError || !mutationActive;
  const formatter = useMemo(
    () =>
      new Intl.DateTimeFormat(lang === "en" ? "en-GB" : lang === "fa" ? "fa-AF" : "ps-AF", {
        dateStyle: "medium",
        timeStyle: "short",
        calendar: "gregory",
      }),
    [lang],
  );
  const date = (stamp: number) => formatter.format(new Date(stamp));

  async function refreshAfterCancellation() {
    const before = version.current;
    // The ledger response switches an unused invitation back to the private
    // pane. Let it do so before fetching every old shared period again.
    await input.current.onChanged().catch(() => {});
    if (current() && version.current === before) await reload();
  }

  async function mutate(work: (signal: AbortSignal) => Promise<unknown>, cancelling = false) {
    if (
      !online ||
      loading ||
      readError ||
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
    try {
      await work(controller.signal);
      if (controller.signal.aborted || !current()) return false;
      if (cancelling) {
        setInvitation("");
        setManageOpen(false);
        onInvitationCancelled?.();
      }
      toast.push(cancelling ? c.inviteCancelled : c.saved, "success");
      setAction(null);
      setReason("");
      if (cancelling) {
        await refreshAfterCancellation();
      } else {
        await reload();
        if (current()) await input.current.onChanged().catch(() => {});
      }
      return true;
    } catch (cause) {
      if (!controller.signal.aborted && current()) {
        const message = failureMessage(cause, c);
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
  const run = (work: (signal: AbortSignal) => Promise<unknown>) => {
    void mutate(work).catch(() => {});
  };

  const latest = selected === choices.at(-1);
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
      .filter((row) => row.kind === "entry" && !row.voided_by_entry_id)
      .map((row) => row.id),
    selected,
  );
  function exportHistory() {
    if (loading || readError || !current()) return;
    const content = sharedHistoryCSV(
      person,
      periods,
      ledger.shared_private_entries ?? [],
      c,
      openHawala ? lang : undefined,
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
        <Button
          type="button"
          variant="ghost"
          size="sm"
          disabled={!online || busy || loading}
          onClick={() => void refreshBoth()}
        >
          {c.refresh}
        </Button>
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
                void mutate((signal) => cancelWebInvitation(pendingInvitation, signal), true).catch(
                  () => {},
                );
              }}
            >
              {c.cancelInvite}
            </Button>
          )}
        </div>
      )}
      <BalanceCheck
        ledger={ledger}
        person={person}
        periods={periods}
        ready={!unavailable && !ledgerRefreshing && !error && !entryType && !action}
      />
      {!online && (
        <p className="shared-notice" role="status">
          {c.offline}
        </p>
      )}
      {readError && (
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
        <p className="shared-notice">{c.empty}</p>
      ) : (
        <>
          <div className="shared-selectors">
            {currencies.length > 1 && (
              <div>
                <label htmlFor={`${id}-currency`}>{c.currency}</label>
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
              <label htmlFor={`${id}-period`}>{c.period}</label>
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
            {cards.map((card) => {
              const balance = signedAmount(card.value, c);
              return (
                <div key={card.title} className={`shared-balance ${balance.sign}`}>
                  <p>{card.title}</p>
                  <strong dir="ltr">
                    {balance.amount}
                    <small>{metalUnitLabel(tab!.currency)}</small>
                  </strong>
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
            <div className="shared-actions">
              <Button
                type="button"
                variant="brand"
                disabled={unavailable || !!entryType || !!action}
                onClick={() => {
                  setSavedEntryID("");
                  setEntryType("debt");
                  setError("");
                }}
              >
                <Icon name="up" /> {labels.outgoing}
              </Button>
              <Button
                type="button"
                variant="outline"
                disabled={unavailable || !!entryType || !!action}
                onClick={() => {
                  setSavedEntryID("");
                  setEntryType("payment");
                  setError("");
                }}
              >
                <Icon name="down" /> {labels.incoming}
              </Button>
            </div>
          ) : (
            <p className="shared-notice">{c.viewOnly}</p>
          )}
          {entryType && (
            <SharedEntryForm
              key={tab!.id}
              vaultID={ledger.vault_id}
              tab={tab!}
              type={entryType}
              label={entryType === "debt" ? labels.outgoing : labels.incoming}
              busy={busy}
              online={
                online &&
                !loading &&
                !readError &&
                mutationActive &&
                (gold || !isMetal(tab!.currency))
              }
              onCancel={() => {
                onPendingChange?.(hasPendingWebWrite());
                setEntryType(null);
                setError("");
              }}
              onSave={async (request, upload, confirmed) => {
                let uploaded = false;
                const saved = await mutate(async (signal) => {
                  if (!confirmed) await appendWebTabEntry(tab!, request, signal);
                  if (current() && !signal.aborted) uploaded = await upload(request.id);
                });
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
                firstEntryID={sharedDueOfferEntry(periods, selected, savedEntryID, throughSeq)}
                throughSeq={throughSeq}
                onOfferChecked={() => setSavedEntryID("")}
                date={date}
                mutate={mutate}
              />
            )}
          {error && (
            <p className="shared-error" role="alert">
              {error}
            </p>
          )}
          <div className="shared-history-title">
            <h4>{c.history}</h4>
            <Button
              type="button"
              variant="ghost"
              size="sm"
              disabled={loading || readError || busy}
              title={c.exportHelp}
              onClick={exportHistory}
            >
              {c.export}
            </Button>
            {sharedPeriodCanSettle(selected, financial, pending) && (
              <Button
                type="button"
                variant="outline"
                size="sm"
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
            <form
              className="shared-action-confirm"
              onSubmit={(event) => {
                event.preventDefault();
                if (unavailable) return;
                if (action.kind === "dispute")
                  run((signal) =>
                    disputeWebTabEntry(tab!, action.entry.id, reason, action.entry.rev, signal),
                  );
                else if (action.kind === "void")
                  run((signal) => voidWebTabEntry(tab!, action.entry.id, signal));
                else if (action.kind === "settle")
                  run((signal) => settleWebTab(tab!, settlementID.current!, signal));
                else run((signal) => closeWebSharedAccount(tab!, signal));
              }}
            >
              <strong>
                {action.kind === "void"
                  ? c.confirmWithdraw
                  : action.kind === "settle"
                    ? c.settle
                    : action.kind === "close"
                      ? c.close
                      : c.confirmDispute}
              </strong>
              <p>
                {action.kind === "void"
                  ? c.withdrawHelp
                  : action.kind === "settle"
                    ? c.settleHelp
                    : action.kind === "close"
                      ? c.closeHelp
                      : `${money(minorUnits(action.entry.amount))} ${metalUnitLabel(tab!.currency)}`}
              </p>
              {action.kind === "dispute" && (
                <label>
                  {c.reason}
                  <Input
                    value={reason}
                    disabled={busy}
                    maxLength={300}
                    onChange={(event) => setReason(event.target.value)}
                  />
                </label>
              )}
              <div className="shared-actions">
                <Button type="submit" variant="brand" disabled={unavailable}>
                  {busy
                    ? c.saving
                    : action.kind === "void"
                      ? c.withdraw
                      : action.kind === "settle"
                        ? c.settle
                        : action.kind === "close"
                          ? c.confirmClose
                          : c.confirmDispute}
                </Button>
                <Button
                  type="button"
                  variant="ghost"
                  disabled={busy}
                  onClick={() => {
                    setAction(null);
                    setReason("");
                    setError("");
                  }}
                >
                  {c.cancel}
                </Button>
              </div>
            </form>
          )}
          <ol className="shared-history">
            {history.length === 0 && <li className="shared-notice">{c.empty}</li>}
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
              const status = cancelled
                ? c.voided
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
              return (
                <li
                  key={entry.id}
                  className={`shared-history-entry ${cancelled ? "is-cancelled" : ""}`}
                >
                  <div className="shared-entry-summary">
                    <div>
                      <strong>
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
                      <time>{date(entry.occurred_at_ms)}</time>
                    </div>
                    <div className={`shared-entry-amount ${gave ? "positive" : "negative"}`}>
                      <strong dir="ltr">
                        {money(minorUnits(entry.amount))}{" "}
                        <small>{metalUnitLabel(tab!.currency)}</small>
                      </strong>
                      <span className={`shared-status status-${cancelled ? "void" : entry.status}`}>
                        {status}
                      </span>
                    </div>
                  </div>
                  {entry.note && (
                    <p className="shared-entry-note" dir="auto">
                      {entry.note}
                    </p>
                  )}
                  {media.button(entry.id)}
                  {gold &&
                    !cancelled &&
                    entry.kind === "entry" &&
                    entry.created_by === tab!.you &&
                    tab!.closed_at_ms == null &&
                    entry.seq > throughSeq &&
                    ["owner", "editor", "manager"].includes(ledger.role) && (
                      <div className="shared-actions">
                        <Button
                          type="button"
                          variant="ghost"
                          size="sm"
                          disabled={unavailable || !!entryType || !!action}
                          onClick={() => setEditingStock(entry.id)}
                        >
                          <Icon name="inventory" /> {inventoryCopy[lang].title}
                        </Button>
                        {editingStock === entry.id && (
                          <SharedStockDialog
                            key={entry.id}
                            entry={entry}
                            currency={tab!.currency}
                            vaultID={ledger.vault_id}
                            direction={gave ? "out" : "in"}
                            online={online}
                            onClose={(saved) => {
                              setEditingStock("");
                              onPendingChange?.(hasPendingWebWrite());
                              if (saved) toast.push(c.saved, "success");
                            }}
                          />
                        )}
                      </div>
                    )}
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
                  {entry.dispute_reason && (
                    <p className="shared-entry-note" dir="auto">
                      {entry.dispute_reason}
                    </p>
                  )}
                  {(canReview || canVoid) && (
                    <div className="shared-actions">
                      {canReview && (
                        <>
                          <Button
                            type="button"
                            size="sm"
                            variant="brand"
                            disabled={unavailable || !!entryType || !!action}
                            onClick={() =>
                              run((signal) => acceptWebTabEntry(tab!, entry.id, entry.rev, signal))
                            }
                          >
                            {c.accept}
                          </Button>
                          <Button
                            type="button"
                            size="sm"
                            variant="outline"
                            disabled={unavailable || !!entryType || !!action}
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
                          disabled={unavailable || !!entryType || !!action}
                          onClick={() => {
                            setAction({ kind: "void", entry });
                            setError("");
                          }}
                        >
                          {c.withdraw}
                        </Button>
                      )}
                    </div>
                  )}
                </li>
              );
            })}
          </ol>
          <PrivateHistory
            peers={peers}
            ledger={ledger}
            person={person}
            currency={selectedCurrency}
            disabled={unavailable || !!entryType || !!action}
            onEdit={onPrivateEdit}
            onDelete={onPrivateDelete}
          />
          {access?.manage && tab!.closed_at_ms == null && (
            <details
              className="shared-management"
              open={manageOpen}
              onToggle={(event) => setManageOpen(event.currentTarget.open)}
            >
              <summary>{c.manage}</summary>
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
  vaultID,
  direction,
  online,
  onClose,
}: {
  entry: WebTabEntry;
  currency: string;
  vaultID: string;
  direction: "in" | "out";
  online: boolean;
  onClose: (saved: boolean) => void;
}) {
  const { lang } = useI18n();
  const c = workspaceCopy[lang],
    t = inventoryCopy[lang];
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
      await saveTallyStock(session, vaultID, draft);
      onClose(true);
    } catch (cause) {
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
  tab,
  type,
  label,
  busy,
  online,
  onSave,
  onCancel,
}: {
  vaultID: string;
  tab: WebTab;
  type: "debt" | "payment";
  label: string;
  busy: boolean;
  online: boolean;
  onSave: (
    request: WebTabAppend,
    upload: (entryID: string) => Promise<boolean>,
    confirmed: boolean,
  ) => Promise<void>;
  onCancel: () => void;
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
  });
  const link = useRef<InventoryChange | null>(null);
  const [linkError, setLinkError] = useState<"partial" | "failedLink" | null>(null);
  const request = useRef<Parameters<typeof onSave>[0] | null>(null);
  const submitting = useRef(false);
  async function submit(event: FormEvent) {
    event.preventDefault();
    if (submitting.current || busy || media.busy || media.needsPro || !online) return;
    setError("");
    if (!request.current) {
      if (stock.invalid) {
        setError(t.invalid);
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
      link.current = inventory ? inventoryChange(inventory, request.current.id, 0) : null;
    }
    submitting.current = true;
    try {
      await onSave(
        request.current,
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
      const waiting = uncertainResult(cause);
      setUncertain(waiting);
      if (!waiting) request.current = null;
      setError(failureMessage(cause, c));
    } finally {
      submitting.current = false;
    }
  }
  return (
    <form
      className="shared-entry-form"
      onSubmit={submit}
      aria-label={`${c.add} · ${label}`}
    >
      <h4>{label}</h4>
      <div className="shared-form-fields">
        <div>
          <label htmlFor={`${id}-amount`}>
            <AmountLabel currency={metalUnitLabel(tab.currency)}>{c.amount}</AmountLabel>
          </label>
          <Input
            id={`${id}-amount`}
            inputMode="decimal"
            dir="ltr"
            required
            value={amount}
            disabled={busy || uncertain || confirmed}
            onChange={(event) => stock.manualAmount(event.target.value)}
          />
        </div>
        <div>
          <label htmlFor={`${id}-date`}>{c.date}</label>
          <Input
            id={`${id}-date`}
            type="datetime-local"
            dir="ltr"
            required
            value={occurred}
            disabled={busy || uncertain || confirmed}
            onChange={(event) => setOccurred(event.target.value)}
          />
        </div>
      </div>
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
      <label htmlFor={`${id}-note`}>{c.note}</label>
      <Input
        id={`${id}-note`}
        value={note}
        maxLength={500}
        disabled={busy || uncertain || confirmed}
        onChange={(event) => setNote(event.target.value)}
      />
      <MediaPicker media={media} disabled={busy || uncertain} retryOnly={confirmed} />
      {confirmed && !busy && (
        <p role="status" className="shared-notice">
          {linkError ? t[linkError] : media.c.savedPartial}
        </p>
      )}
      {uncertain && (
        <p role="status" className="shared-notice">
          {c.uncertain}
        </p>
      )}
      {error && (
        <p role="alert" className="shared-error">
          {error}
        </p>
      )}
      <div className="shared-actions">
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
        <Button type="button" variant="ghost" disabled={busy || uncertain} onClick={onCancel}>
          {confirmed ? media.c.close : c.cancel}
        </Button>
      </div>
    </form>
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
    <details className="shared-private-history">
      <summary>
        {c.privateHistory} · {rows.length}
      </summary>
      <p>{c.privateHelp}</p>
      {media.dialog}
      <ol>
        {rows.map((entry) => (
          <li key={entry.id}>
            <span>
              {entry.type === "debt" ? c.gave : c.received}
              <time>{localDateValue(entry.created_at)}</time>
            </span>
            <strong dir="ltr">
              {money(minorUnits(entry.amount_afn))} {metalUnitLabel(currency)}
            </strong>
            {entry.disputed_at != null && (
              <p className="shared-status status-disputed">{c.disputed}</p>
            )}
            {entry.settled_at != null && <p className="shared-status">{c.settled}</p>}
            <EntryNote entry={entry} peers={peers} />
            {media.button(entry.id)}
            {!entry.read_only && !entry.transfer_id && !entry.hawala_id && (onEdit || onDelete) && (
              <div className="shared-actions">
                {onEdit && (
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    disabled={disabled}
                    onClick={() => onEdit(entry)}
                  >
                    {c.edit}
                  </Button>
                )}
                {onDelete && (
                  <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    disabled={disabled}
                    onClick={() => onDelete(entry)}
                  >
                    {c.remove}
                  </Button>
                )}
              </div>
            )}
          </li>
        ))}
      </ol>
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
}: Props) {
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
        setError(failureMessage(cause, c));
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
            : failureMessage(cause, c),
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
