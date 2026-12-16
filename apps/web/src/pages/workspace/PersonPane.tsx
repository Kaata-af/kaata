import { useId } from "react";
import { useI18n } from "../../lib/i18n";
import type { WebEntry, WebLedger, WebPerson } from "../../lib/web-ledger";
import { CreditPanel } from "./CreditPanel";
import { customerGroupCopy } from "./CustomerGroups";
import { EntryHistory } from "./EntryHistory";
import { PersonLifecycle } from "./PersonLifecycle";
import { PersonNotePanel } from "./PersonNotePanel";
import { SharedAccountStart, SharedTallies } from "./SharedTallies";
import { WebBillShare } from "./WebBillShare";
import { WhatsAppReminder } from "./WhatsAppReminder";
import { workspaceCopy } from "./copy";
import { canCreateInWebBook, hideWebTotals, limitedWebBook } from "../../lib/web-visibility";
import { money, type CurrencyBalance } from "./model";
import { Icon } from "./WorkspaceUI";
import "./PersonPane.css";

export function PersonPane({
  ledger,
  person,
  balances,
  entries,
  ready,
  canWrite,
  canAmend,
  canEditPeople,
  canEditNote,
  canConfigure,
  canStartShared,
  sharedRefreshVersion,
  onBack,
  onEditPerson,
  onNewEntry,
  onEditEntry,
  onDeleteEntry,
  onExport,
  onAssignGroups,
  onPendingChange,
  onNoteSettled,
  onChanged,
  onLifecycleChanged,
}: {
  ledger: WebLedger;
  person: WebPerson;
  balances: readonly CurrencyBalance[];
  entries: readonly WebEntry[];
  ready: boolean;
  canWrite: boolean;
  canAmend: boolean;
  canEditPeople: boolean;
  canEditNote: boolean;
  canConfigure: boolean;
  canStartShared: boolean;
  sharedRefreshVersion: number;
  onBack: () => void;
  onEditPerson: () => void;
  onNewEntry: (type: WebEntry["type"]) => void;
  onEditEntry: (entry: WebEntry) => void;
  onDeleteEntry: (entry: WebEntry) => void;
  onExport: () => void;
  onAssignGroups: () => void;
  onPendingChange: (pending: boolean) => void;
  onNoteSettled: () => void;
  onChanged: () => Promise<void>;
  onLifecycleChanged: () => Promise<void>;
}) {
  const { lang } = useI18n();
  const c = workspaceCopy[lang];
  const groupsCopy = customerGroupCopy[lang];
  const headingId = useId();
  const isShared = person.read_only_reason === "shared_tab";
  const limited = limitedWebBook(ledger);
  const hideTotals = hideWebTotals(ledger);
  const assignedGroups = ledger.customer_groups?.filter((group) =>
    person.group_ids?.includes(group.id),
  );

  return (
    <section className="workspace-detail" aria-labelledby={headingId}>
      <div className="person-overview">
        <button type="button" className="workspace-back" onClick={onBack}>
          <Icon name="back" />
          {c.back}
        </button>
        <header className="person-overview-header">
          <div className="workspace-avatar large" aria-hidden="true">
            {person.name.slice(0, 1)}
          </div>
          <div className="person-overview-identity">
            <h2 id={headingId} data-workspace-person-heading tabIndex={-1} dir="auto">
              {person.name}
            </h2>
            {(person.phone_e164 || isShared) && (
              <div className="person-overview-meta">
                {person.phone_e164 && <bdi>{person.phone_e164}</bdi>}
                {isShared && <span className="workspace-group-label">{c.shared}</span>}
              </div>
            )}
          </div>
          {canAmend && (
            <button
              type="button"
              className="workspace-icon-button"
              aria-label={c.editPerson}
              title={c.editPerson}
              onClick={onEditPerson}
            >
              <Icon name="edit" />
            </button>
          )}
        </header>

        {!isShared && !hideTotals && (
          <div className="person-balances" aria-label={c.balance}>
            {balances.map(({ currency, balance }) => (
              <div
                key={currency}
                className={`person-balance ${balance > 0n ? "collect" : balance < 0n ? "pay" : ""}`}
              >
                <span>
                  {balance !== 0n && <Icon name={balance > 0n ? "down" : "up"} />}
                  {balance > 0n ? c.theyOwe : balance < 0n ? c.youOwe : c.allClear}
                </span>
                <strong dir="ltr">
                  {money(balance)} <small>{currency}</small>
                </strong>
              </div>
            ))}
          </div>
        )}
        {(!limited || canCreateInWebBook(ledger, "entry.create")) &&
          (!isShared || person.shared?.private_writable) && (
            <div className="person-entry-actions">
              <button
                type="button"
                className="workspace-button received"
                disabled={!canWrite}
                onClick={() => onNewEntry("payment")}
              >
                <Icon name="down" /> {c.received}
              </button>
              <button
                type="button"
                className="workspace-button gave"
                disabled={!canWrite}
                onClick={() => onNewEntry("debt")}
              >
                <Icon name="up" /> {c.gave}
              </button>
            </div>
          )}
        {!isShared && !limited && (
          <div className="person-share-actions">
            <WhatsAppReminder ledger={ledger} person={person} balances={balances} ready={ready} />
            <WebBillShare ledger={ledger} person={person} online={ready} />
          </div>
        )}
      </div>
      {!limited && (
        <details className="person-details">
          <summary>
            <Icon name="settings" />
            {c.customerDetails}
            <Icon name="chevron" />
          </summary>
          <div className="person-details-content">
            {assignedGroups?.length || (ledger.customer_groups?.length && canEditPeople) ? (
              <div className="person-share-actions">
                {assignedGroups?.map((group) => (
                  <span className="workspace-group-label" key={group.id} dir="auto">
                    {group.name}
                  </span>
                ))}
                {person.archived_at == null &&
                  !!ledger.customer_groups?.length &&
                  canEditPeople && (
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
              online={canStartShared}
              onChanged={onChanged}
            />
            <div className="person-share-actions">
              <PersonLifecycle
                ledger={ledger}
                person={person}
                canChange={canEditPeople}
                onPendingChange={onPendingChange}
                onChanged={onLifecycleChanged}
              />
            </div>
          </div>
        </details>
      )}

      {isShared && !limited ? (
        <SharedTallies
          ledger={ledger}
          onPendingChange={onPendingChange}
          person={person}
          online={ready}
          refreshKey={sharedRefreshVersion}
          onPrivateEdit={canAmend ? onEditEntry : undefined}
          onPrivateDelete={canAmend ? onDeleteEntry : undefined}
          onChanged={onChanged}
        />
      ) : (
        <EntryHistory
          vaultID={ledger.vault_id}
          entries={entries}
          canAmend={canAmend}
          hideTotals={hideTotals}
          onExport={limited ? undefined : onExport}
          onEdit={onEditEntry}
          onDelete={onDeleteEntry}
        />
      )}
    </section>
  );
}
