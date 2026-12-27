// Off the list, back on it, hidden and shown again. The message that follows has
// Undo, and that works after the page has moved on.
import { useEffect, useRef, useState } from "react";
import { useToast } from "../../components/Toast";
import { hideSharedCustomer, showSharedCustomer } from "../../lib/hidden-shared-customers";
import { getWebSession, isSameWebSession } from "../../lib/web-auth";
import {
  archiveWebPeople,
  hasPendingWebWrite,
  restoreWebPerson,
  undoWebArchive,
  type WebLedger,
  type WebPerson,
} from "../../lib/web-ledger";
import { workspaceCopy } from "./copy";
import { isSharedCustomer } from "./customer-removal";
import { counted, selectionCopy } from "./selection-copy";
import { shortName, useTallyWords } from "./tally-words";
import { mutationError } from "./WorkspaceModal";

export function useCustomerRemoval(ledger: WebLedger | null, onSettled: (saved: boolean) => void) {
  const words = useTallyWords();
  const t = selectionCopy[words.lang];
  const { push } = useToast();
  const [busy, setBusy] = useState(false);
  const running = useRef<Promise<void> | null>(null);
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
            mutationError(cause, workspaceCopy[words.lang]),
            "error",
            again && { label: words.edit("undo"), run: again },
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

  const sayBack = (people: readonly WebPerson[]) =>
    push(
      people.length === 1
        ? t.back.replace("{name}", () => `\u2068${shortName(people[0].name)}\u2069`)
        : counted(people.length, "", t.backMany),
      "success",
    );

  /** Throws when it did not work, and says nothing then. */
  async function off(people: readonly WebPerson[]) {
    if (!ledger) return;
    const session = getWebSession();
    const { vault_id: vault } = ledger;
    const shared = people.filter(isSharedCustomer);
    const own = people.filter((person) => !shared.includes(person));
    if (own.length) await archiveWebPeople(ledger, own);
    for (const person of shared) await hideSharedCustomer(vault, person.relationship_id);
    // Somebody nothing was written with is on no list once they are off this one. So
    // this waits for a removal that is being saved, and stays when it fails.
    const back = () => {
      if (!session || !isSameWebSession(getWebSession(), session)) return;
      change(
        async () => {
          if (own.length) await undoWebArchive(ledger, own);
          for (const person of shared) await showSharedCustomer(vault, person.relationship_id);
        },
        () => sayBack(people),
        back,
      );
    };
    push(
      people.length === 1
        ? words.edit(shared.length ? "hidden" : "removed", { name: shortName(people[0].name) })
        : words.edit("removedMany", { count: people.length }),
      "success",
      { label: words.edit("undo"), run: back },
    );
  }

  return {
    busy,
    /** After the question. The dialog shows what went wrong. */
    off,
    /** Without a question. */
    remove(people: readonly WebPerson[], after?: () => void) {
      if (running.current || !people.length) return;
      change(
        () => off(people),
        () => after?.(),
      );
    },
    /** From "Removed from the list", or from the hidden ones. */
    bringBack(person: WebPerson) {
      if (running.current || !ledger) return;
      let taken = false;
      change(
        async () => {
          if (person.archived_at != null)
            taken = (await restoreWebPerson(ledger, person)).phoneTaken;
          else await showSharedCustomer(ledger.vault_id, person.relationship_id);
        },
        () => taken
          ? push(words.edit("restoredWithoutPhone", { name: shortName(person.name) }), "success")
          : sayBack([person]),
      );
    },
  };
}
export type CustomerRemoval = ReturnType<typeof useCustomerRemoval>;
