import { useId, useMemo, useRef } from "react";
import { useI18n } from "../../lib/i18n";
import { useWebEntryLabels } from "../../lib/web-entry-action-labels";
import { transferCopy, metalUnitLabel } from "../../lib/mobile-domain";
import { isTransferAccount } from "../../lib/web-transfer";
import {
  onlyUnusedInvitations,
  type WebEntry,
  type WebLedger,
  type WebPerson,
} from "../../lib/web-ledger";
import { PersonTotal } from "./CombinedTotal";
import { CreditPanel } from "./CreditPanel";
import { BalanceCheck } from "./BalanceCheck";
import { customerGroupCopy } from "./CustomerGroups";
import { EntryHistory } from "./EntryHistory";
import { PersonLifecycle } from "./PersonLifecycle";
import { settledListCopy } from "./SettledListChoice";
import { PersonNotePanel } from "./PersonNotePanel";
import { SharedAccountStart, SharedTallies } from "./SharedTallies";
import { UnsentMark } from "./UnsentWork";
import { WebBillShare } from "./WebBillShare";
import { WhatsAppReminder } from "./WhatsAppReminder";
import { workspaceCopy } from "./copy";
import { canCreateInWebBook, hideWebTotals, limitedWebBook } from "../../lib/web-visibility";
import { money, sharingBadge, type CurrencyBalance } from "./model";
import { PHONE, useMedia } from "./use-media";
import { Button, CardAmount, Icon } from "./WorkspaceUI";
import "./PersonPane.css";

export function PersonPane({
  ledger,
  person,
  balances,
  entries,
  ready,
  canRecordShared,
  unsent = false,
  refreshing,
  canWrite,
  canAmend,
  canDelete = canAmend,
  canEditPeople,
  canEditPerson = canEditPeople,
  canManageGroups = canEditPeople,
  canEditNote,
  canConfigure,
  canStartShared,
  sharedRefreshVersion,
  onBack,
  onEditPerson,
  onNewEntry,
  onTransfer,
  onConvertBalance,
  onOpenPeer,
  onEditEntry,
  onDeleteEntry,
  onExport,
  onAssignGroups,
  onPendingChange,
  onNoteSettled,
  onChanged,
  onLifecycleChanged,
  onRemoved,
  onSettled,
  onShowInSettledList,
}: {
  ledger: WebLedger;
  person: WebPerson;
  balances: readonly CurrencyBalance[];
  entries: readonly WebEntry[];
  ready: boolean;
  /** A tally of a shared account can be saved now, here or on the server. */
  canRecordShared: boolean;
  /** Something about this customer is not on the server yet. */
  unsent?: boolean;
  refreshing?: boolean;
  canWrite: boolean;
  canAmend: boolean;
  canDelete?: boolean;
  canEditPerson?: boolean;
  canEditPeople: boolean;
  canManageGroups?: boolean;
  canEditNote: boolean;
  canConfigure: boolean;
  canStartShared: boolean;
  sharedRefreshVersion: number;
  onBack: () => void;
  onEditPerson: () => void;
  onNewEntry: (type: WebEntry["type"]) => void;
  onTransfer?: () => void;
  onConvertBalance?: () => void;
  onOpenPeer?: (id: string, trigger: HTMLButtonElement) => void;
  onEditEntry: (entry: WebEntry) => void;
  onDeleteEntry: (entry: WebEntry) => void;
  onExport: () => void;
  onAssignGroups: () => void;
  onPendingChange: (pending: boolean) => void;
  onNoteSettled: () => void;
  onChanged: () => Promise<void>;
  onLifecycleChanged: () => Promise<void>;
  onRemoved: () => void;
  onSettled?: () => Promise<void>;
  onShowInSettledList?: () => void;
}) {
  const { lang } = useI18n();
  const c = workspaceCopy[lang];
  const labels = useWebEntryLabels(lang, c);
  const groupsCopy = customerGroupCopy[lang];
  const headingId = useId();
  const heading = useRef<HTMLHeadingElement>(null);
  const details = useRef<HTMLDetailsElement>(null);
  const badge = sharingBadge(person);
  const isShared = person.read_only_reason === "shared_tab" && !onlyUnusedInvitations(person);
  const limited = limitedWebBook(ledger);
  const hideTotals = hideWebTotals(ledger);
  const peers = useMemo(() => {
    if (limited || !onOpenPeer) return;
    const transfers = (isShared ? (ledger.shared_private_entries ?? []) : entries).filter(
      (row) => row.relationship_id === person.relationship_id && row.transfer_id && !row.is_deleted,
    );
    if (!transfers.length) return;
    const currenciesByTransfer = new Map<string, string>();
    const balanceExchanges = new Set<string>();
    for (const row of transfers) {
      if (!row.transfer_id) continue;
      const earlier = currenciesByTransfer.get(row.transfer_id);
      if (earlier && earlier !== row.currency) balanceExchanges.add(row.transfer_id);
      currenciesByTransfer.set(row.transfer_id, row.currency);
    }
    const references = currenciesByTransfer;
    const customers = new Map(
      ledger.people.filter(isTransferAccount).map((row) => [row.relationship_id, row]),
    );
    const linked = new Map<string, WebPerson>();
    for (const row of [...ledger.entries, ...(ledger.shared_private_entries ?? [])]) {
      if (
        !row.transfer_id ||
        !references.has(row.transfer_id) ||
        row.is_deleted ||
        row.relationship_id === person.relationship_id
      )
        continue;
      const peer = customers.get(row.relationship_id);
      if (peer) linked.set(row.transfer_id, peer);
    }
    return { linked, balanceExchanges, open: onOpenPeer };
  }, [limited, isShared, onOpenPeer, entries, ledger, person.relationship_id]);
  const assignedGroups = ledger.customer_groups?.filter((group) =>
    person.group_ids?.includes(group.id),
  );
  const focusPrivateCustomer = () => {
    if (details.current) details.current.open = false;
    heading.current?.focus();
  };

  // On a phone these sit in the bar below the history, which also selects.
  const docked = useMedia(PHONE) && (!isShared || limited);
  const entryActions = canCreateInWebBook(ledger, "entry.create") &&
    (!isShared || person.shared?.private_writable) && (
      <div className="person-entry-actions">
        <button
          type="button"
          className="workspace-button received"
          disabled={!canWrite}
          onClick={() => onNewEntry("payment")}
        >
          <Icon name="down" /> {labels.incoming}
        </button>
        <button
          type="button"
          className="workspace-button gave"
          disabled={!canWrite}
          onClick={() => onNewEntry("debt")}
        >
          <Icon name="up" /> {labels.outgoing}
        </button>
      </div>
    );

  return (
    <section className="workspace-detail" aria-labelledby={headingId}>
      <header className="person-header">
        <button
          type="button"
          className="workspace-button icon-only person-back"
          aria-label={c.back}
          title={c.back}
          onClick={onBack}
        >
          <Icon name="back" />
        </button>
        <div className="workspace-avatar" aria-hidden="true">
          {Array.from(person.name.trim())[0]?.toLocaleUpperCase(lang)}
        </div>
        <div className="person-identity">
          <h2 ref={heading} id={headingId} data-workspace-person-heading tabIndex={-1}>
            <bdi dir="auto">{person.name}</bdi>
            <UnsentMark id={person.relationship_id} />
          </h2>
          {(person.phone_e164 || badge) && (
            <div className="person-meta">
              {person.phone_e164 && <bdi dir="ltr">{person.phone_e164}</bdi>}
              {badge && <span>{c[badge]}</span>}
            </div>
          )}
        </div>
        {canEditPerson && (
          <button
            type="button"
            className="workspace-button icon-only"
            aria-label={c.editPerson}
            title={c.editPerson}
            onClick={onEditPerson}
          >
            <Icon name="edit" />
          </button>
        )}
      </header>

      <div className="person-overview">
        {!isShared && !hideTotals && (
          <div className="person-balances" aria-label={c.balance}>
            {balances.map(({ currency, balance }) => (
              <div
                key={currency}
                className="money-paper person-balance"
                data-side={balance > 0n ? "collect" : balance < 0n ? "pay" : "even"}
              >
                <span>
                  {balance !== 0n && <Icon name={balance > 0n ? "down" : "up"} />}
                  {balance > 0n ? c.theyOwe : balance < 0n ? c.youOwe : c.allClear}
                </span>
                <CardAmount value={money(balance)} dir="ltr">
                  {money(balance)} <small>{metalUnitLabel(currency)}</small>
                </CardAmount>
              </div>
            ))}
            <PersonTotal balances={balances} />
          </div>
        )}
        {!docked && entryActions}
        {!isShared && !limited && (
          <div className="person-share-actions">
            <WhatsAppReminder
              ledger={ledger}
              person={person}
              balances={balances}
              ready={ready && !unsent}
            />
            {/* A bill keeps its amounts for good, so it waits for them to be saved. */}
            <WebBillShare ledger={ledger} person={person} online={ready && !unsent} />
            {entries.length > 0 && (
              <BalanceCheck
                ledger={ledger}
                person={person}
                ready={ready && !refreshing && !unsent}
              />
            )}
          </div>
        )}
      </div>
      {!limited && (
        <details ref={details} className="person-details">
          <summary>
            <Icon name="settings" />
            {c.customerDetails}
            <Icon name="chevron" />
          </summary>
          <div className="person-details-content">
            {onTransfer && (
              <button
                className="workspace-button"
                type="button"
                aria-haspopup="dialog"
                disabled={!canWrite}
                onClick={onTransfer}
              >
                <Icon name="transfer" /> {transferCopy[lang].title}
              </button>
            )}
            {onConvertBalance && (
              <button
                className="workspace-button"
                type="button"
                aria-haspopup="dialog"
                disabled={!canWrite}
                onClick={onConvertBalance}
              >
                <Icon name="transfer" /> {transferCopy[lang].convert}
              </button>
            )}
            {assignedGroups?.length || (ledger.customer_groups?.length && canManageGroups) ? (
              <div className="person-share-actions">
                {assignedGroups?.map((group) => (
                  <span className="workspace-group-label" key={group.id} dir="auto">
                    {group.name}
                  </span>
                ))}
                {person.archived_at == null &&
                  !!ledger.customer_groups?.length &&
                  canManageGroups && (
                    <button type="button" className="workspace-button" onClick={onAssignGroups}>
                      {groupsCopy.assign}
                    </button>
                  )}
              </div>
            ) : null}
            <PersonNotePanel
              ledger={ledger}
              person={person}
              canEdit={canEditNote}
              onWriteSettled={onNoteSettled}
              onSaved={async () => {
                onNoteSettled();
                await onChanged();
              }}
            />
            <CreditPanel
              ledger={ledger}
              person={person}
              balances={ledger.credit_balances_complete ? balances : undefined}
              canConfigure={canConfigure}
              onSaved={onChanged}
            />
            <SharedAccountStart
              ledger={ledger}
              person={person}
              online={canStartShared && !unsent}
              onChanged={onChanged}
              onInvitationCancelled={focusPrivateCustomer}
            />
            <div className="person-lifecycle">
              <PersonLifecycle
                ledger={ledger}
                person={person}
                canChange={canEditPeople}
                canSettle={canAmend}
                onPendingChange={onPendingChange}
                onChanged={onLifecycleChanged}
                onRemoved={onRemoved}
                onSettled={onSettled}
              />
            </div>
          </div>
        </details>
      )}

      {onShowInSettledList && (
        <Button type="button" variant="outline" size="sm" onClick={onShowInSettledList}>
          {settledListCopy[lang].show}
        </Button>
      )}
      {isShared && !limited ? (
        <SharedTallies
          peers={peers}
          ledgerRefreshing={refreshing}
          ledger={ledger}
          onPendingChange={onPendingChange}
          person={person}
          online={ready}
          canRecord={canRecordShared}
          refreshKey={sharedRefreshVersion}
          onPrivateEdit={canAmend ? onEditEntry : undefined}
          onPrivateDelete={canDelete ? onDeleteEntry : undefined}
          onInvitationCancelled={focusPrivateCustomer}
          onChanged={onChanged}
          onSettled={onSettled}
        />
      ) : (
        <EntryHistory
          peers={peers}
          ledger={ledger}
          entries={entries}
          balances={balances}
          actions={docked ? entryActions : undefined}
          onDeleted={(saved) => {
            onNoteSettled();
            if (saved) void onChanged();
          }}
          canAmend={canAmend}
          canDelete={canDelete}
          hideTotals={hideTotals}
          onExport={limited ? undefined : onExport}
          onEdit={onEditEntry}
          onDelete={onDeleteEntry}
        />
      )}
    </section>
  );
}
