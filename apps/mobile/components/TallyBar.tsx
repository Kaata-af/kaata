// The last line of an opened tally. It stays the same component when the tally is
// deleted, so the word "Deleted" is read out and Undo is the next thing to reach.
import { editText, valueText } from "../lib/edit-text";
import { useDeletion, type Deletion } from "../lib/deletions";
import {
  deletedView,
  tallyValue,
  type RecordAction,
  type RecordButton,
  type RecordView,
} from "../lib/record-view";
import type { Entry } from "../lib/types";
import { RecordActions, recordBarButton } from "./RecordActions";

/** A tally that was just deleted and keeps its place until the next visit. */
export type RowDeletion = {
  /** With Undo, as long as the data says it still works. */
  deletion: Deletion | null;
  /** A shared one is gone for the other side too: it can only be written again. */
  again?: boolean;
};

export function TallyBar({
  entry,
  view,
  deleted,
  busyAction,
  onAction,
  isScrolling,
}: {
  entry: Entry;
  view: RecordView | null;
  deleted?: RowDeletion | null;
  busyAction?: RecordAction | null;
  onAction?: (entry: Entry, button: RecordButton) => void;
  isScrolling?: () => boolean;
}) {
  const step = useDeletion(deleted?.deletion ?? null);
  const shown = deleted
    ? deletedView(step === "open" ? "undo" : deleted.again ? "again" : null)
    : view;
  if (!shown || shown.pills) return null;
  const about = valueText(tallyValue(entry));
  const draw = (button: RecordButton | null) =>
    button && onAction
      ? recordBarButton(button, () => onAction(entry, button), {
          about,
          busy: busyAction === button.action,
          disabled: !!busyAction,
        })
      : null;
  return (
    <RecordActions
      testID="tally-actions"
      start={draw(shown.start)}
      end={shown.word ? { word: editText(shown.word) } : draw(shown.end)}
      isScrolling={isScrolling}
    />
  );
}
