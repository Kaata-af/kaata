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
  const working = useRef(false);
  // Undo is still there after this page has moved on.
  const settled = useRef(onSettled);
  useEffect(() => {
    settled.current = onSettled;
  });
  async function change(work: () => Promise<void>, done: () => void) {
    if (working.current) return;
    working.current = true;
    setBusy(true);
    try {
      await work();
      done();
      settled.current(true);
    } catch (cause) {
      if (!hasPendingWebWrite()) push(mutationError(cause, workspaceCopy[lang]), "error");
      settled.current(false);
    } finally {
      working.current = false;
      setBusy(false);
    }
  }
  function remove(people: readonly WebPerson[], after?: () => void) {
    const session = getWebSession();
    const undo = () => {
      if (!session || !isSameWebSession(getWebSession(), session)) return;
      void change(
        () => undoWebArchive(ledger, people),
        () => push(t.undone, "success"),
      );
    };
    void change(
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
