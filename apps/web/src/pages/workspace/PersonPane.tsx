import { useContext, useId, useMemo, useRef, useState } from "react";
import { useToast } from "../../components/Toast";
import { useI18n } from "../../lib/i18n";
import { webCustomerNumbersAvailable } from "../../lib/web-customer-numbers";
import { customerContact } from "./CustomerNumber";
import { useWebEntryLabels } from "../../lib/web-entry-action-labels";
import { transferCopy, metalUnitLabel } from "../../lib/mobile-domain";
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
import { ConfirmDelete } from "./ConfirmDelete";
import { CustomerEditor } from "./CustomerEditor";
import {
  leaveWay,
  needsQuestion,
  removalQuestion,
  type RemovalQuestion,
} from "./customer-removal";
import { EntryHistory } from "./EntryHistory";
import { HawalaHistoryAccess } from "./EntryNote";
import { PersonLifecycle } from "./PersonLifecycle";
import { settledListCopy } from "./SettledListChoice";
import { PersonNotePanel } from "./PersonNotePanel";
import { RecordActions } from "./RecordActions";
import { SharedAccountStart, SharedTallies } from "./SharedTallies";
import { UnsentMark } from "./UnsentWork";
import { LiveLink } from "./LiveLink";
import { WebBillShare } from "./WebBillShare";
import { WhatsAppReminder } from "./WhatsAppReminder";
import { workspaceCopy } from "./copy";
import { tallyPlaces } from "./tally-entry";
import { useTallyWords } from "./tally-words";
import { useCustomerRemoval } from "./use-customer-removal";
import type { TallyRoads, TransferStart } from "./use-private-tallies";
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
  opened,
  canWrite,
  canAmend,
  canEditPeople,
  canEditPerson = canEditPeople,
  canManageGroups = canEditPeople,
  books = false,
  keepSettled = false,
  canEditNote,
  canConfigure,
  canStartShared,
  sharedRefreshVersion,
  onBack,
  onKeepSettled,
  onNewEntry,
  onTransfer,
  onTransferAgain,
  onConvertBalance,
  onOpenPeer,
  onOpenBill,
  onExport,
  onAssignGroups,
  onPendingChange,
  onNoteSettled,
  onChanged,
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
  /** The tally that was recorded a moment ago. It stands open. */
  opened?: string;
  canWrite: boolean;
  canAmend: boolean;
  canEditPerson?: boolean;
  canEditPeople: boolean;
  canManageGroups?: boolean;
  /** Bills and hawalas can be opened. */
  books?: boolean;
  /** They stay in the main list once they are settled. */
  keepSettled?: boolean;
  canEditNote: boolean;
  canConfigure: boolean;
  canStartShared: boolean;
  sharedRefreshVersion: number;
  onBack: () => void;
  /** False when this browser could not keep it. */
  onKeepSettled?: (keep: boolean) => boolean;
  onNewEntry: (type: WebEntry["type"]) => void;
  onTransfer?: () => void;
  /** The transfer page with these values. */
  onTransferAgain?: (start: TransferStart) => void;
  onConvertBalance?: () => void;
  onOpenPeer?: (id: string) => void;
  onOpenBill?: (number: string) => void;
  onExport: () => void;
  onAssignGroups: () => void;
  onPendingChange: (pending: boolean) => void;
  onNoteSettled: () => void;
  onChanged: () => Promise<void>;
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
  const words = useTallyWords();
  const { push } = useToast();
  const hawala = useContext(HawalaHistoryAccess)?.open;
  const roads: TallyRoads = {
    person: onOpenPeer,
    hawala,
    bill: onOpenBill,
    transfer: onTransferAgain,
  };
  // Whether they may at all. A lost connection takes no button away.
  const places = useMemo(
    () =>
      tallyPlaces({
        ledger,
        person,
        writable:
          person.archived_at == null &&
          (!person.read_only || !!person.shared) &&
          canCreateInWebBook(ledger, "entry.create"),
        books,
        hawalas: !!hawala,
      }),
    [ledger, person, books, !!hawala],
  );
  const assignedGroups = ledger.customer_groups?.filter((group) =>
    person.group_ids?.includes(group.id),
  );
  const focusPrivateCustomer = () => {
    if (details.current) details.current.open = false;
    heading.current?.focus();
  };

  // ─── Changing the customer, and off the list ────────────────────────────────
  const settled = (saved: boolean) => {
    onNoteSettled();
    if (saved) void onChanged();
  };
  const removal = useCustomerRemoval(ledger, settled);
  const [editing, setEditing] = useState(false);
  const [asking, setAsking] = useState<RemovalQuestion | null>(null);
  const way = limited ? null : leaveWay(ledger, person);
  const leave = way === "remove" && !canEditPeople ? null : way;
  const question = () =>
    leave === "remove" && needsQuestion(ledger, [person])
      ? removalQuestion([person], () => balances, words)
      : null;
  const removeNow = () => {
    const asks = question();
    if (asks) setAsking(asks);
    else removal.remove([person], onRemoved);
  };
  const archived = person.archived_at != null;
  const editWord = canEditPerson
    ? leave === "hide"
      ? "editOrHide"
      : leave
        ? "editOrRemove"
        : "edit"
    : leave
      ? "hide"
      : null;

  const phone = useMedia(PHONE);
  // On a phone these sit in the bar below the history, which also selects.
  const docked = phone && (!isShared || limited);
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

  const contact = customerContact(person, webCustomerNumbersAvailable(ledger));
  const meta = (
    <div className="person-meta">
      <span>
        {contact ? <bdi dir="ltr">{contact}</bdi> : words.edit("noPhoneInList")}
      </span>
      {badge && <span>{c[badge]}</span>}
    </div>
  );
  const change = archived
    ? canEditPeople &&
      !limited && (
        <button
          type="button"
          className="workspace-button"
          disabled={removal.busy}
          onClick={() => removal.bringBack(person)}
        >
          <Icon name="undo" />
          {words.edit("bringBack")}
        </button>
      )
    : editWord && (
        <button
          type="button"
          className="workspace-button"
          aria-haspopup="dialog"
          onClick={() => setEditing(true)}
        >
          <Icon name={editWord === "hide" ? "box" : "edit"} />
          {words.edit(editWord)}
        </button>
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
          {!phone && meta}
        </div>
        {!phone && change}
      </header>
      {phone && (
        <div className="person-line">
          {meta}
          {change}
        </div>
      )}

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
        {!limited && (
          <div className="person-share-actions">
            {!isShared && (
              <>
                <WhatsAppReminder
                  ledger={ledger}
                  person={person}
                  balances={balances}
                  ready={ready && !unsent}
                />
                {/* A bill keeps its amounts for good, so it waits for them to be saved. */}
                <WebBillShare ledger={ledger} person={person} online={ready && !unsent} />
              </>
            )}
            <LiveLink key={`${ledger.vault_id}:${person.relationship_id}`} ledger={ledger} person={person} />
            {!isShared && entries.length > 0 && (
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
                canSettle={canAmend}
                onPendingChange={onPendingChange}
                onChanged={onChanged}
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
          ledgerRefreshing={refreshing}
          ledger={ledger}
          onPendingChange={onPendingChange}
          person={person}
          places={places}
          roads={roads}
          opened={opened}
          online={ready}
          canRecord={canRecordShared}
          refreshKey={sharedRefreshVersion}
          onInvitationCancelled={focusPrivateCustomer}
          onChanged={onChanged}
          onSettled={onSettled}
        />
      ) : (
        <EntryHistory
          ledger={ledger}
          person={person}
          entries={entries}
          balances={balances}
          places={places}
          ready={canRecordShared}
          opened={opened}
          roads={roads}
          actions={docked ? entryActions : undefined}
          empty={
            canEditPerson &&
            leave === "remove" && (
              <RecordActions
                start={{
                  label: words.edit("edit"),
                  icon: "edit",
                  onPress: () => setEditing(true),
                }}
                end={{
                  label: words.edit("removeFromList"),
                  icon: "box",
                  busy: removal.busy,
                  onPress: removeNow,
                }}
              />
            )
          }
          onSettled={settled}
          hideTotals={hideTotals}
          onExport={limited ? undefined : onExport}
        />
      )}
      {editing && (
        <CustomerEditor
          ledger={ledger}
          person={person}
          canEdit={canEditPerson}
          leave={leave}
          question={question()}
          keepSettled={keepSettled}
          onKeepSettled={onKeepSettled}
          onLeave={async () => {
            await removal.off([person]);
            setEditing(false);
            settled(true);
            onRemoved();
          }}
          onSaved={() => {
            setEditing(false);
            push(c.saved, "success");
            settled(true);
          }}
          onUnsure={() => {
            setEditing(false);
            settled(false);
          }}
          onClose={() => setEditing(false)}
        />
      )}
      {asking && (
        <ConfirmDelete
          title={asking.title}
          body={asking.lines}
          confirm={asking.confirm}
          red={false}
          onConfirm={() => removal.off([person])}
          onClose={(saved) => {
            setAsking(null);
            settled(saved);
            if (saved) onRemoved();
          }}
        />
      )}
    </section>
  );
}
