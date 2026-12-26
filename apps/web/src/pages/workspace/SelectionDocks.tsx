import { useState, type ReactNode } from "react";
import { useToast } from "../../components/Toast";
import { useI18n } from "../../lib/i18n";
import { useWebEntryLabels } from "../../lib/web-entry-action-labels";
import { summarizeEntryHistory } from "../../lib/web-history";
import {
  archiveWebPeople,
  canArchiveWebPerson,
  deleteWebEntries,
  emptyWebPeople,
  type WebEntry,
  type WebLedger,
  type WebPerson,
} from "../../lib/web-ledger";
import { ActionDock } from "./ActionDock";
import { workspaceCopy } from "./copy";
import { totals, type PersonBalanceMap } from "./model";
import { ConfirmDelete } from "./ConfirmDelete";
import { SelectionPanel } from "./SelectionPanel";
import { counted, selectionCopy } from "./selection-copy";
import { useQuickRemoval } from "./use-quick-removal";
import type { Selection } from "./use-selection";
import { Icon } from "./WorkspaceUI";

type DockProps = {
  ledger: WebLedger;
  selection: Selection;
  // The page's own buttons, on a phone.
  rest?: ReactNode;
  ready: boolean;
  // A save finished, or could not be confirmed.
  onSettled: (saved: boolean) => void;
};

export function PeopleDock({
  ledger,
  selection,
  rest,
  ready,
  onSettled,
  balances,
  defaultCurrency,
}: DockProps & {
  // Missing for a seat that may not see what people owe.
  balances?: PersonBalanceMap;
  defaultCurrency: string;
}) {
  const { lang } = useI18n();
  const t = selectionCopy[lang];
  const c = workspaceCopy[lang];
  const { push } = useToast();
  const [removing, setRemoving] = useState<readonly WebPerson[] | null>(null);
  const quick = useQuickRemoval(ledger, onSettled);
  const picked = ledger.people.filter((person) => selection.ids.has(person.relationship_id));
  const removable = picked.filter(canArchiveWebPerson);
  const staying = picked.filter((person) => !canArchiveWebPerson(person));
  const names = new Intl.ListFormat(lang).format(staying.slice(0, 5).map(({ name }) => name));
  const note = staying.length > 0 && t.staying.replace("{names}", names);
  const sums = balances ? totals(picked, balances, defaultCurrency) : [];
  return (
    <>
      <ActionDock selecting={selection.active} rest={rest}>
        <SelectionPanel
          selection={selection}
          labels={{ incoming: c.collect, outgoing: c.pay }}
          totals={sums.map(({ currency, collect, pay }) => ({
            currency,
            incoming: collect,
            outgoing: pay,
            net: collect - pay,
          }))}
          action={
            removable.length || !note ? (
              <button
                type="button"
                className="workspace-button pick-remove"
                disabled={!ready || quick.busy}
                onClick={() => {
                  if (!note && removable.length && removable.every(emptyWebPeople(ledger)))
                    quick.remove(removable, selection.stop);
                  else setRemoving(removable);
                }}
              >
                <Icon name="trash" />
                {t.remove}
                {note && ` (${removable.length})`}
              </button>
            ) : (
              <p className="pick-note">{note}</p>
            )
          }
        />
      </ActionDock>
      {removing && (
        <ConfirmDelete
          title={counted(removing.length, t.removeOne, t.removeMany)}
          body={t.removeHelp}
          note={note}
          confirm={t.remove}
          onConfirm={() => archiveWebPeople(ledger, removing)}
          onClose={(saved) => {
            setRemoving(null);
            if (saved) {
              selection.stop();
              push(counted(removing.length, t.removedOne, t.removedMany), "success");
            }
            onSettled(saved);
          }}
        />
      )}
    </>
  );
}

export function EntriesDock({
  ledger,
  selection,
  rest,
  ready,
  onSettled,
  entries,
}: DockProps & { entries: readonly WebEntry[] }) {
  const { lang } = useI18n();
  const t = selectionCopy[lang];
  const labels = useWebEntryLabels(lang, workspaceCopy[lang]);
  const { push } = useToast();
  const [deleting, setDeleting] = useState<readonly WebEntry[] | null>(null);
  const picked = entries.filter((entry) => selection.ids.has(entry.id));
  return (
    <>
      <ActionDock selecting={selection.active} rest={rest}>
        <SelectionPanel
          selection={selection}
          labels={labels}
          totals={summarizeEntryHistory(picked).map(({ currency, given, received }) => ({
            currency,
            incoming: received,
            outgoing: given,
            net: given - received,
          }))}
          action={
            <button
              type="button"
              className="workspace-button pick-remove"
              aria-haspopup="dialog"
              disabled={!ready}
              onClick={() => setDeleting(picked)}
            >
              <Icon name="trash" />
              {t.delete}
            </button>
          }
        />
      </ActionDock>
      {deleting && (
        <ConfirmDelete
          title={counted(deleting.length, t.deleteOne, t.deleteMany)}
          body={t.deleteHelp}
          confirm={t.delete}
          onConfirm={() => deleteWebEntries(ledger, deleting)}
          onClose={(saved) => {
            setDeleting(null);
            if (saved) {
              selection.stop();
              push(counted(deleting.length, t.deletedOne, t.deletedMany), "success");
            }
            onSettled(saved);
          }}
        />
      )}
    </>
  );
}
