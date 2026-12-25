import { useId, useLayoutEffect, useRef, useState, type FormEvent } from "react";
import { Pencil } from "lucide-react";
import { useToast } from "../../components/Toast";
import { SelectField } from "../../components/ui/select-field";
import { useI18n } from "../../lib/i18n";
import type { Lang } from "../../lib/language";
import { hawalaCopy } from "../../lib/mobile-domain";
import { WebApiError } from "../../lib/web-auth";
import {
  cleanHawalaNote,
  HAWALA_NOTE_MAX,
  hawalaNoteLanguage,
  hawalaNoteText,
  hawalaPostings,
  hawalaReference,
  readHawalaNote,
  rememberHawalaNoteLanguage,
  translateHawalaNote,
  typeHawalaNote,
  type HawalaNote,
} from "../../lib/web-hawala-notes";
import { saveWebHawalaNote, type WebEntry, type WebLedger } from "../../lib/web-ledger";
import { workspaceCopy } from "./copy";
import { minorUnits, money } from "./model";
import { Icon } from "./WorkspaceUI";

export const hawalaNoteCopy = {
  en: {
    field: (name: string) => `Note in ${name}’s account`,
    hint: (name: string) =>
      `Add anything you need, such as who finally gets the money. ${name} sees this on their bill.`,
    note: "Note",
    language: "Note language",
    list: "Notes in accounts",
    edit: "Edit note",
    phone: "The phone app keeps showing the first note for now.",
    save: "Save note",
    saved: "Note saved.",
    required: "Write a note first.",
    conflict: "Someone changed this note. It now says:",
    replace: "Save again to use your text.",
    failed: "The note could not be saved. Check your connection and try again.",
    missing: "This note can no longer be changed. Refresh the Kaata.",
  },
  fa: {
    field: (name: string) => `یادداشت در حساب ${name}`,
    hint: (name: string) =>
      `هر چه لازم است بنویسید، مثلاً پول در آخر به کی می‌رسد. ${name} این را در بیل خود می‌بیند.`,
    note: "یادداشت",
    language: "زبان یادداشت",
    list: "یادداشت‌ها در حساب‌ها",
    edit: "ویرایش یادداشت",
    phone: "اپ موبایل فعلاً همان یادداشت اول را نشان می‌دهد.",
    save: "ثبت یادداشت",
    saved: "یادداشت ثبت شد.",
    required: "اول یادداشت را بنویسید.",
    conflict: "کسی این یادداشت را تغییر داده است. حالا نوشته است:",
    replace: "برای استفاده از متن خود، دوباره ثبت کنید.",
    failed: "یادداشت ثبت نشد. اتصال انترنت را بررسی و دوباره تلاش کنید.",
    missing: "این یادداشت دیگر تغییر داده نمی‌شود. کاتا را تازه کنید.",
  },
  ps: {
    field: (name: string) => `د ${name} په حساب کې یادښت`,
    hint: (name: string) =>
      `هر څه چې اړین وي ولیکئ، لکه پیسې په پای کې چا ته رسېږي. ${name} دا په خپل بل کې ویني.`,
    note: "یادښت",
    language: "د یادښت ژبه",
    list: "په حسابونو کې یادښتونه",
    edit: "یادښت سمول",
    phone: "د موبایل اپ اوس لا هم لومړی یادښت ښيي.",
    save: "یادښت ساتل",
    saved: "یادښت خوندي شو.",
    required: "لومړی یادښت ولیکئ.",
    conflict: "چا دا یادښت بدل کړی دی. اوس داسې دی:",
    replace: "د خپل متن د کارولو لپاره یې بیا وساتئ.",
    failed: "یادښت خوندي نه شو. انټرنېټ وګورئ او بیا هڅه وکړئ.",
    missing: "دا یادښت نور نه بدلېږي. کاتا تازه کړئ.",
  },
};
const languageNames: Record<Lang, string> = { fa: "دری", ps: "پښتو", en: "English" };
const languageOptions = (["fa", "ps", "en"] as const).map((value) => ({
  value,
  label: languageNames[value],
}));

// The note and the language of its reference. An empty field saves the plain
// reference, so it shows that instead of asking for a text.
export function HawalaNoteField({
  label,
  hint,
  note,
  number,
  onChange,
}: {
  label: string;
  hint?: string;
  note: HawalaNote;
  // Unknown when an older server left it out and the note no longer says it.
  number: string | null;
  onChange: (note: HawalaNote) => void;
}) {
  const { lang } = useI18n();
  const id = useId();
  const reference = number ?? "";
  return (
    <div className="hawala-field hawala-note-field">
      <label htmlFor={id}>{label}</label>
      <div className="workspace-joined">
        <input
          id={id}
          type="text"
          dir="auto"
          autoComplete="off"
          maxLength={HAWALA_NOTE_MAX}
          placeholder={
            number === null ? undefined : hawalaReference(note.language, reference, note.action)
          }
          aria-describedby={hint ? id + "-hint" : undefined}
          value={hawalaNoteText(note, reference)}
          onChange={(event) => onChange(typeHawalaNote(note, event.target.value, reference))}
        />
        {number !== null && (
          <SelectField
            dir={lang === "en" ? "ltr" : "rtl"}
            aria-label={hawalaNoteCopy[lang].language}
            // With the reference gone, any language can bring it back.
            value={note.reference ? note.language : ""}
            placeholder={languageNames[note.language]}
            options={languageOptions}
            onValueChange={(value) => onChange(translateHawalaNote(note, value as Lang))}
          />
        )}
      </div>
      {hint && <small id={id + "-hint"}>{hint}</small>}
    </div>
  );
}

export function HawalaNoteDialog({
  ledger,
  entry: opened,
  onClose,
  onRefresh,
}: {
  ledger: WebLedger;
  entry: WebEntry;
  onClose: () => void;
  // Resolves once the accounts show the latest notes.
  onRefresh: () => Promise<void>;
}) {
  const { lang } = useI18n();
  const toast = useToast();
  const t = hawalaNoteCopy[lang];
  const c = workspaceCopy[lang];
  const dialog = useRef<HTMLDialogElement>(null);
  const heading = useId();
  // After a conflict the refreshed entry holds the text to compare against.
  const entry =
    hawalaPostings(ledger, opened.hawala_id ?? "").find((row) => row.id === opened.id) ?? opened;
  const person = ledger.people.find((row) => row.relationship_id === entry.relationship_id);
  const [first] = useState(() =>
    readHawalaNote(opened.note ?? "", hawalaNoteLanguage(ledger, person)),
  );
  const number = first?.number ?? opened.hawala_description?.number ?? null;
  const [note, setNote] = useState<HawalaNote>(() =>
    first
      ? { language: first.language, action: first.action, reference: true, words: first.words }
      : {
          language: hawalaNoteLanguage(ledger, person),
          reference: false,
          words: opened.note ?? "",
        },
  );
  const [chosen, setChosen] = useState<Lang | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<"required" | "failed" | "missing" | "conflict" | null>(null);

  useLayoutEffect(() => {
    const node = dialog.current!;
    node.showModal();
    const input = node.querySelector("input");
    input?.focus();
    input?.setSelectionRange(input.value.length, input.value.length);
    return () => node.close();
  }, []);

  async function submit(event: FormEvent) {
    event.preventDefault();
    event.stopPropagation();
    if (busy) return;
    const text =
      cleanHawalaNote(hawalaNoteText(note, number ?? "")) ||
      (number === null ? "" : hawalaReference(note.language, number, note.action));
    if (!text) return setError("required");
    if (text === entry.note) return onClose();
    setBusy(true);
    setError(null);
    try {
      await saveWebHawalaNote(ledger, entry, text);
    } catch (cause) {
      const conflict = cause instanceof WebApiError && cause.code === "hawala_note_conflict";
      const missing = cause instanceof WebApiError && [403, 404].includes(cause.status);
      if (conflict || missing) await onRefresh();
      setError(conflict ? "conflict" : missing ? "missing" : "failed");
      return setBusy(false);
    }
    if (chosen) rememberHawalaNoteLanguage(ledger.vault_id, chosen);
    await onRefresh();
    toast.push(t.saved, "success");
    onClose();
  }
  function dismiss() {
    if (!busy) onClose();
  }

  return (
    <dialog
      ref={dialog}
      className="workspace-dialog hawala-note-dialog"
      aria-labelledby={heading}
      onCancel={(event) => {
        event.preventDefault();
        event.stopPropagation();
        dismiss();
      }}
    >
      <form onSubmit={(event) => void submit(event)}>
        <div className="workspace-dialog-heading">
          <h2 id={heading}>{t.edit}</h2>
          <button
            type="button"
            className="workspace-icon-button"
            disabled={busy}
            aria-label={c.close}
            onClick={dismiss}
          >
            <Icon name="close" />
          </button>
        </div>
        <fieldset disabled={busy}>
          <HawalaNoteField
            label={person ? t.field(person.name) : t.edit}
            hint={person && t.hint(person.name)}
            note={note}
            number={number}
            onChange={(next) => {
              if (next.language !== note.language) setChosen(next.language);
              setNote(next);
              setError(null);
            }}
          />
          <p className="workspace-dialog-description">{t.phone}</p>
        </fieldset>
        {error && (
          <p className="workspace-form-error" role="alert">
            {t[error]}{" "}
            {error === "conflict" && (
              <>
                <q>
                  <bdi>{entry.note}</bdi>
                </q>{" "}
                {t.replace}
              </>
            )}
          </p>
        )}
        <div className="workspace-dialog-footer">
          <button type="button" className="workspace-button" disabled={busy} onClick={dismiss}>
            {c.cancel}
          </button>
          <button type="submit" className="workspace-button primary" disabled={busy}>
            {busy ? c.saving : t.save}
          </button>
        </div>
      </form>
    </dialog>
  );
}

// What each customer reads about this hawala. A corrected hawala has several
// entries in one account, and each of them carries its own note.
export function HawalaAccountNotes({
  ledger,
  hawala,
  onEdit,
}: {
  ledger: WebLedger;
  hawala: string;
  onEdit?: (entry: WebEntry) => void;
}) {
  const { lang } = useI18n();
  const t = hawalaNoteCopy[lang];
  const h = hawalaCopy[lang];
  const heading = useId();
  const postings = hawalaPostings(ledger, hawala);
  if (!postings.length) return null;
  return (
    <section className="hawala-notes" aria-labelledby={heading}>
      <h3 id={heading}>{t.list}</h3>
      <ul role="list">
        {postings.map((entry) => {
          const name =
            ledger.people.find((row) => row.relationship_id === entry.relationship_id)?.name ?? "—";
          return (
            <li key={entry.id}>
              <span className="hawala-notes-text">
                <small>
                  <bdi>{name}</bdi>
                  <span>
                    {entry.type === "debt" ? h.debitChange : h.creditChange}{" "}
                    <bdi dir="ltr">
                      {money(minorUnits(String(entry.amount_afn)))} {entry.currency}
                    </bdi>
                  </span>
                </small>
                <bdi>{entry.note || "—"}</bdi>
              </span>
              {onEdit && (
                <button
                  type="button"
                  className="workspace-icon-button"
                  aria-label={`${t.edit} · ${name}`}
                  title={t.edit}
                  onClick={() => onEdit(entry)}
                >
                  <Pencil aria-hidden="true" />
                </button>
              )}
            </li>
          );
        })}
      </ul>
    </section>
  );
}
