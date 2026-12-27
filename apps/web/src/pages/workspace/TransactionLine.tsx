// One line of the daybook. It opens in place: a bill shows what was sold, and the
// last line of every row is the bar with Edit and Delete.
import type { ReactNode } from "react";
import {
  billNumber,
  hawalaCopy,
  transactionTime,
  type RecordValue,
} from "../../lib/mobile-domain";
import type { Transaction } from "../../lib/web-transactions";
import { BookLine, LineShortcuts, type LinePanel } from "./BookLine";
import { workspaceCopy } from "./copy";
import { inventoryCopy } from "./inventory-copy";
import { recordBarButton, recordIcons, type BarButton } from "./RecordActions";
import { SaleSummary } from "./SaleSummary";
import type { TallyWords } from "./tally-words";
import { transactionsCopy } from "./transactions-copy";
import { incoming, type DaybookRow } from "./transactions-model";
import { UnsentMark } from "./UnsentWork";
import { Icon } from "./WorkspaceUI";

const owner: Record<string, RecordValue> = { owner: { word: "ownerWord" } };

/** Why a line can't be changed by this person, or null. */
export const rightsReason = (
  may: { create: boolean; amend: boolean; delete: boolean },
  words: TallyWords,
): string | null =>
  may.amend && may.delete
    ? null
    : words.text({ key: may.create ? "whyAdd" : "whyView", values: owner });

export function TransactionLine({
  row,
  words,
  open,
  arrive,
  unsent,
  may,
  disabled,
  photos,
  hawala,
  onToggle,
  onEdit,
  onDelete,
}: {
  row: DaybookRow;
  words: TallyWords;
  open: boolean;
  arrive?: boolean;
  /** The server does not have its last change yet. */
  unsent: boolean;
  may: { create: boolean; amend: boolean; delete: boolean };
  /** Nothing can be saved right now. */
  disabled: boolean;
  /** The photos of the paper bill. */
  photos?: ReactNode;
  /** Of a commission: the number of its hawala, and the way there. */
  hawala?: { number: string; open?: () => void };
  onToggle: () => void;
  onEdit: (row: Transaction) => void;
  onDelete: (row: Transaction) => void;
}) {
  const { lang } = words;
  const c = workspaceCopy[lang];
  const t = transactionsCopy[lang];
  const linked = "hawalaId" in row;
  const side = incoming(row.kind) ? "collect" : "pay";
  const sum = words.amount(row.amount_minor, row.currency);
  const about = [!linked && row.bill?.customer, row.category].filter(Boolean);
  const label = words.list([`${t[row.kind]} ${sum}`, words.date(transactionTime(row.date))]);
  const edit = !linked && may.amend;
  const remove = !linked && may.delete;
  const editing: BarButton | null = edit
    ? recordBarButton({ action: "edit" }, words, () => onEdit(row), { about: label, disabled })
    : null;
  const deleting: BarButton | null = remove
    ? recordBarButton({ action: "delete" }, words, () => onDelete(row), { about: label, disabled })
    : null;

  const panel = (): LinePanel => {
    if (linked) {
      const number: RecordValue = { text: hawala?.number ?? "" };
      if (!hawala?.open)
        return { says: [words.text({ key: "whyHawalaClosed", values: owner })] };
      return {
        says: [words.text({ key: "whyHawala", values: { number } })],
        start: recordBarButton({ action: "openHawala", values: { number } }, words, hawala.open),
      };
    }
    return {
      more: row.bill && <SaleSummary sale={row} currencyOnly />,
      says: [unsent && words.edit("whySending"), rightsReason(may, words)],
      start: editing,
      end: deleting,
    };
  };
  return (
    <BookLine
      id={row.id}
      className="workspace-row"
      label={label}
      open={open}
      arrive={arrive}
      onToggle={onToggle}
      panel={panel}
    >
      <span className="workspace-tile" data-side={side} aria-hidden="true">
        <Icon name={side === "collect" ? "down" : "up"} />
      </span>
      <div className="transaction-title">
        <strong>
          {t[row.kind]}
          <UnsentMark id={linked ? row.hawalaId : row.id} />
        </strong>
        {about.length > 0 && (
          <span>
            {about.map((part, at) => (
              <bdi key={at}>{part}</bdi>
            ))}
          </span>
        )}
      </div>
      <div className="transaction-note">
        {linked && hawala?.open ? (
          <button
            type="button"
            className="hawala-ref"
            aria-label={hawalaCopy[lang].viewHawala + " · " + row.note}
            onClick={hawala.open}
          >
            <bdi>
              {/* "#1042" stays whole inside a right-to-left note. */}
              {row.note.split(/(#\S+)/).map((part, at) =>
                at % 2 ? (
                  <bdi key={at} dir="ltr">
                    {part}
                  </bdi>
                ) : (
                  part
                ),
              )}
            </bdi>
          </button>
        ) : (
          row.note && <bdi>{row.note}</bdi>
        )}
        {!linked && (row.bill || !!row.stock?.length) && (
          <span className="transaction-tags">
            {row.bill && <bdi>#{billNumber(row.id, row.bill)}</bdi>}
            {!!row.stock?.length && (
              <span>
                {inventoryCopy[lang].title} · {row.stock.length}
              </span>
            )}
          </span>
        )}
      </div>
      <div className="workspace-row-amount" data-side={side}>
        <bdi dir="ltr">{(side === "collect" ? "+" : "−") + sum}</bdi>
      </div>
      {(photos || edit || remove) && (
        <div className="workspace-row-tools">
          {photos}
          {!linked && (edit || remove) && (
            <LineShortcuts
              open={open}
              about={label}
              items={[
                ...(edit
                  ? [{ label: c.edit, icon: recordIcons.edit, onPress: () => onEdit(row), disabled }]
                  : []),
                ...(remove
                  ? [
                      {
                        label: c.delete,
                        icon: recordIcons.delete,
                        onPress: () => onDelete(row),
                        disabled,
                      },
                    ]
                  : []),
              ]}
            />
          )}
        </div>
      )}
    </BookLine>
  );
}
