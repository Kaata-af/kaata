import { useEffect, useRef, useState } from "react";
import { useToast } from "../../components/Toast";
import { useI18n } from "../../lib/i18n";
import { getWebSession, isSameWebSession } from "../../lib/web-auth";
import {
  archiveWebPeople,
  hasPendingWebWrite,
  undoWebArchive,
  type WebLedger,
  type WebPerson,
} from "../../lib/web-ledger";
import { workspaceCopy } from "./copy";
import { counted, selectionCopy } from "./selection-copy";
import { mutationError } from "./WorkspaceModal";

/** Removes people nothing was recorded with. There is no question first,
 *  because one tap on Undo brings them back with their number. */
export function useQuickRemoval(ledger: WebLedger, onSettled: (saved: boolean) => void) {
  const { lang } = useI18n();
  const t = selectionCopy[lang];
  const { push } = useToast();
  const [busy, setBusy] = useState(false);
  const running = useRef<Promise<void> | null>(null);
  // Undo is still there after this page has moved on.
  const settled = useRef(onSettled);
  useEffect(() => {
    settled.current = onSettled;
  });
  /** One after the other. `again` stands in the message when it did not work. */
  function change(work: () => Promise<void>, done: () => void, again?: () => void) {
    const save = async () => {
      setBusy(true);
      try {
        await work();
        done();
        settled.current(true);
      } catch (cause) {
        // The page itself asks to confirm a save that got no answer. This one
        // did not start yet when an earlier save is waiting for that.
        const waits = (cause as { code?: unknown } | null)?.code === "pending_write";
        if (waits || !hasPendingWebWrite())
          push(
            mutationError(cause, workspaceCopy[lang]),
            "error",
            again && { label: t.undo, run: again },
          );
        settled.current(false);
      }
    };
    const mine = (running.current ?? Promise.resolve()).then(save).finally(() => {
      if (running.current !== mine) return;
      running.current = null;
      setBusy(false);
    });
    running.current = mine;
  }
  function remove(people: readonly WebPerson[], after?: () => void) {
    if (running.current) return;
    const session = getWebSession();
    // Someone nothing was recorded with is on no list once they are removed. So
    // this waits for a removal that is being saved, and stays when it fails.
    const undo = () => {
      if (!session || !isSameWebSession(getWebSession(), session)) return;
      change(
        () => undoWebArchive(ledger, people),
        () => push(t.undone, "success"),
        undo,
      );
    };
    change(
      () => archiveWebPeople(ledger, people),
      () => {
        push(
          people.length === 1
            ? t.removedName.replace("{name}", () => `\u2068${people[0].name}\u2069`)
            : counted(people.length, t.removedOne, t.removedMany),
          "success",
          { label: t.undo, run: undo },
        );
        after?.();
      },
    );
  }
  return { busy, remove };
}
