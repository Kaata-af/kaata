import { createContext, useContext } from "react";
import { useI18n } from "../../lib/i18n";
import { hawalaCopy, shownTransferNote, transferNote } from "../../lib/mobile-domain";
import { missingHawalaDescription, readHawalaNote } from "../../lib/web-hawala-notes";
import type { WebEntry } from "../../lib/web-ledger";
import { HawalaNoteAccess, hawalaNoteCopy, HawalaNoteLanguage } from "./HawalaNotes";
import { UnsentRows } from "./UnsentWork";
import { Icon } from "./WorkspaceUI";

// The authorized workspace supplies the history and, if enabled, its journal link.
export const HawalaHistoryAccess = createContext<{ open?: (id: string) => void } | undefined>(
  undefined,
);

// The amount of a hawala follows its journal. Its note is the shopkeeper's.
export function EditNoteButton({ entry }: { entry: WebEntry }) {
  const { lang } = useI18n();
  const tools = useContext(HawalaNoteAccess);
  const unsent = useContext(UnsentRows).has(entry.id);
  if (!tools || unsent || !entry.hawala_id || entry.is_deleted) return null;
  const label = hawalaNoteCopy[lang].edit;
  return (
    <div className="entry-history-controls">
      <button
        type="button"
        className="workspace-icon-button"
        aria-label={`${label} · ${entry.note ?? ""}`}
        title={label}
        onClick={() => tools.edit(entry)}
      >
        <Icon name="edit" />
      </button>
    </div>
  );
}

/** Only the private history can supply the visible other side of a transfer. */
export function EntryNote({ entry, other }: { entry: WebEntry; other?: string }) {
  const { lang } = useI18n();
  const access = useContext(HawalaHistoryAccess);
  const open = access?.open;
  const id = entry.hawala_id;
  if (id && access && !entry.is_deleted) {
    const description = missingHawalaDescription(entry, lang);
    const read = readHawalaNote(entry.note ?? "", lang, entry.hawala_description);
    // A bare number is only a name for the link.
    const bare = read?.follows === "number" && !read.words.trim();
    return (
      <>
        {description && <p dir="auto">{description}</p>}
        {entry.note && (!bare || !open) && <p dir="auto">{entry.note}</p>}
        <div className="hawala-note-links">
          {open && (
            <button className="hawala-ref" type="button" onClick={() => open(id)}>
              {bare && (
                <>
                  <bdi>{entry.note}</bdi> ·{" "}
                </>
              )}
              {hawalaCopy[lang].viewHawala}
            </button>
          )}
          <HawalaNoteLanguage entry={entry} />
        </div>
      </>
    );
  }
  const side = entry.transfer_side ?? (entry.type === "debt" ? "from" : "to");
  const note = entry.transfer_id && !entry.hawala_id
    ? shownTransferNote(
        entry.note || (entry.balance_exchange ? null : transferNote(entry.transfer_id, side, null, lang)),
        other ?? null,
        lang,
      )
    : entry.note;
  return note ? <p dir="auto">{note}</p> : null;
}
