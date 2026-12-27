import { useState, type ReactNode } from "react";
import { useI18n } from "../../lib/i18n";
import { editCopy } from "../../lib/mobile-domain";
import { useWebEntryLabels } from "../../lib/web-entry-action-labels";
import { summarizeEntryHistory } from "../../lib/web-history";
import type { WebEntry, WebLedger, WebPerson } from "../../lib/web-ledger";
import { ActionDock } from "./ActionDock";
import { workspaceCopy } from "./copy";
import { ConfirmDelete } from "./ConfirmDelete";
import { needsQuestion, removalQuestion, type RemovalQuestion } from "./customer-removal";
import { personBalances, totals, type PersonBalanceMap } from "./model";
import { SelectionPanel } from "./SelectionPanel";
import { useTallyWords } from "./tally-words";
import { useCustomerRemoval } from "./use-customer-removal";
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
  const words = useTallyWords();
  const c = workspaceCopy[words.lang];
  const [removing, setRemoving] = useState<{
    people: readonly WebPerson[];
    question: RemovalQuestion;
  } | null>(null);
  const removal = useCustomerRemoval(ledger, onSettled);
  const picked = ledger.people.filter((person) => selection.ids.has(person.relationship_id));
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
            <button
              type="button"
              className="workspace-button"
              disabled={!ready || removal.busy}
              onClick={() => {
                if (!needsQuestion(ledger, picked)) return removal.remove(picked, selection.stop);
                const balancesOf = (person: WebPerson) =>
                  balances ? personBalances(balances, person.relationship_id, defaultCurrency) : [];
                setRemoving({
                  people: picked,
                  question: removalQuestion(picked, balancesOf, words),
                });
              }}
            >
              <Icon name="box" />
              {words.edit("removeFromList")}
            </button>
          }
        />
      </ActionDock>
      {removing && (
        <ConfirmDelete
          title={removing.question.title}
          body={removing.question.lines}
          confirm={removing.question.confirm}
          red={false}
          onConfirm={() => removal.off(removing.people)}
          onClose={(saved) => {
            setRemoving(null);
            if (saved) selection.stop();
            onSettled(saved);
          }}
        />
      )}
    </>
  );
}

export function EntriesDock({
  selection,
  rest,
  ready,
  entries,
  onDelete,
}: Pick<DockProps, "selection" | "rest" | "ready"> & {
  /** Those that can be selected. */
  entries: readonly WebEntry[];
  /** Asks first. The page knows what hangs on them. */
  onDelete: (picked: readonly WebEntry[]) => void;
}) {
  const { lang } = useI18n();
  const labels = useWebEntryLabels(lang, workspaceCopy[lang]);
  const picked = entries.filter((entry) => selection.ids.has(entry.id));
  return (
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
            onClick={() => onDelete(picked)}
          >
            <Icon name="trash" />
            {editCopy[lang].delete}
          </button>
        }
      />
    </ActionDock>
  );
}
