import * as Popover from "@radix-ui/react-popover";
import { ChevronDown, Languages, Pencil } from "lucide-react";
import {
  createContext,
  useContext,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type FormEvent,
} from "react";
import { useToast } from "../../components/Toast";
import { useI18n } from "../../lib/i18n";
import type { Lang } from "../../lib/language";
import { hawalaCopy } from "../../lib/mobile-domain";
import { WebApiError } from "../../lib/web-auth";
import {
  automaticHawalaNote,
  HAWALA_NOTE_MAX,
  hawalaNoteLanguage,
  hawalaNoteText,
  hawalaPostings,
  openHawalaNote,
  rememberHawalaNoteLanguage,
  savedHawalaNote,
  translateHawalaNote,
  typeHawalaNote,
  type HawalaNote,
  type HawalaNoteSource,
} from "../../lib/web-hawala-notes";
import { saveWebHawalaNote, type WebEntry, type WebLedger } from "../../lib/web-ledger";
import { workspaceCopy } from "./copy";
import { MenuChoices, MenuSheet, usePanel } from "./MenuSheet";
import { minorUnits, money } from "./model";
import { UnsentRows } from "./UnsentWork";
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
    stale: "Someone changed this note. Look at it and try again.",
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
    stale: "کسی این یادداشت را تغییر داده است. آن را ببینید و دوباره کوشش کنید.",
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
    stale: "چا دا یادښت بدل کړی دی. ویې ګورئ او بیا هڅه وکړئ.",
    failed: "یادښت خوندي نه شو. انټرنېټ وګورئ او بیا هڅه وکړئ.",
    missing: "دا یادښت نور نه بدلېږي. کاټه تازه کړئ.",
  },
};
const languageNames: Record<Lang, string> = { fa: "دری", ps: "پښتو", en: "English" };
const languages = ["fa", "ps", "en"] as const;

// Whoever may correct entries can reword a saved note where it is shown.
export type HawalaNoteTools = {
  ledger: WebLedger;
  edit: (entry: WebEntry) => void;
  // Resolves once the accounts show the latest notes.
  refresh: () => Promise<void>;
};
export const HawalaNoteAccess = createContext<HawalaNoteTools | undefined>(undefined);

async function saveNote(
  { ledger, refresh }: Pick<HawalaNoteTools, "ledger" | "refresh">,
  entry: WebEntry,
  text: string,
) {
  try {
    await saveWebHawalaNote(ledger, entry, text);
  } catch (cause) {
    const conflict = cause instanceof WebApiError && cause.code === "hawala_note_conflict";
    const missing = cause instanceof WebApiError && [403, 404].includes(cause.status);
    if (conflict || missing) await refresh();
    return conflict ? "conflict" : missing ? "missing" : "failed";
  }
  await refresh();
  return null;
}

// The whole note with its language beside the label. An empty field saves the
// automatic note, so it shows that instead of asking for a text.
export function HawalaNoteField({
  label,
  hint,
  note,
  source,
  onChange,
}: {
  label: string;
  hint?: string;
  note: HawalaNote;
  // Unknown when an older server left the number out and the note lost it.
  source: HawalaNoteSource | null;
  onChange: (note: HawalaNote) => void;
}) {
  const { lang } = useI18n();
  const id = useId();
  const field = useRef<HTMLTextAreaElement>(null);
  const about = source ?? { number: "" };
  const text = hawalaNoteText(note, about);
  const automatic = source ? automaticHawalaNote(note.language, source, note.action) : undefined;
  useLayoutEffect(() => {
    const node = field.current;
    if (!node || CSS.supports("field-sizing", "content")) return;
    node.style.height = "auto";
    node.style.height = `${node.scrollHeight + node.offsetHeight - node.clientHeight}px`;
  }, [text]);
  return (
    <div className="hawala-field hawala-note-field">
      <div className="hawala-note-heading">
        <label htmlFor={id}>{label}</label>
        {source && (
          <div
            className="hawala-note-languages"
            role="group"
            aria-label={hawalaNoteCopy[lang].language}
          >
            {languages.map((language) => (
              <button
                type="button"
                key={language}
                aria-pressed={note.follows !== "nothing" && note.language === language}
                onClick={() => onChange(translateHawalaNote(note, language, source))}
              >
                {languageNames[language]}
              </button>
            ))}
          </div>
        )}
      </div>
      <textarea
        id={id}
        ref={field}
        rows={1}
        dir={text ? "auto" : note.language === "en" ? "ltr" : "rtl"}
        autoComplete="off"
        enterKeyHint="done"
        maxLength={HAWALA_NOTE_MAX}
        placeholder={automatic}
        aria-describedby={hint ? id + "-hint" : undefined}
        value={text}
        onChange={(event) =>
          onChange(typeHawalaNote(note, event.target.value.replace(/\s*\n\s*/g, " "), about))
        }
        // A note is one line. Enter moves on, as in every other field.
        onKeyDown={(event) => {
          if (event.key !== "Enter" || event.nativeEvent.isComposing) return;
          event.preventDefault();
          event.currentTarget.form?.requestSubmit();
        }}
      />
      {hint && <small id={id + "-hint"}>{hint}</small>}
    </div>
  );
}

// Writes a saved note again in another language, right where it is read. Each
// choice shows the text it saves.
export function HawalaNoteLanguage({ entry }: { entry: WebEntry }) {
  const tools = useContext(HawalaNoteAccess);
  const unsent = useContext(UnsentRows).has(entry.id);
  if (!tools || unsent || !entry.hawala_id || entry.is_deleted) return null;
  return <NoteLanguageMenu tools={tools} entry={entry} />;
}

function NoteLanguageMenu({ tools, entry }: { tools: HawalaNoteTools; entry: WebEntry }) {
  const { lang } = useI18n();
  const toast = useToast();
  const panel = usePanel();
  const [busy, setBusy] = useState(false);
  const t = hawalaNoteCopy[lang];
  const { ledger } = tools;
  const person = ledger.people.find((row) => row.relationship_id === entry.relationship_id);
  const { note, source } = openHawalaNote(entry, hawalaNoteLanguage(ledger, person));
  if (!source) return null;
  const texts = Object.fromEntries(
    languages.map((language) => [
      language,
      savedHawalaNote(translateHawalaNote(note, language, source), source),
    ]),
  ) as Record<Lang, string>;
  const current = note.follows === "nothing" ? null : languageNames[note.language];
  async function choose(language: Lang) {
    panel.dismiss();
    if (busy || texts[language] === entry.note) return;
    setBusy(true);
    const error = await saveNote(tools, entry, texts[language]);
    setBusy(false);
    if (!error) rememberHawalaNoteLanguage(ledger.vault_id, language);
    toast.push(
      error ? t[error === "conflict" ? "stale" : error] : t.saved,
      error ? "error" : "success",
    );
  }
  return (
    <MenuSheet
      label={t.language}
      panel={panel}
      align="start"
      className="hawala-note-menu"
      trigger={
        <Popover.Trigger asChild>
          <button
            type="button"
            ref={panel.button}
            className="hawala-note-language"
            aria-label={[t.language, current].filter(Boolean).join(" · ")}
            title={t.language}
            disabled={busy}
          >
            <Languages aria-hidden="true" />
            {current}
            <ChevronDown aria-hidden="true" />
          </button>
        </Popover.Trigger>
      }
    >
      <MenuChoices
        title={t.language}
        value={languages.find((language) => texts[language] === entry.note) ?? ""}
        options={languages.map((language) => ({
          value: language,
          label: (
            <>
              {languageNames[language]}
              <small>{texts[language]}</small>
            </>
          ),
        }))}
        onChange={(language) => void choose(language as Lang)}
      />
    </MenuSheet>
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
  const [first] = useState(() => openHawalaNote(opened, hawalaNoteLanguage(ledger, person)));
  const { source } = first;
  const [note, setNote] = useState(first.note);
  const [chosen, setChosen] = useState<Lang | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<"required" | "failed" | "missing" | "conflict" | null>(null);

  useLayoutEffect(() => {
    const node = dialog.current!;
    node.showModal();
    const input = node.querySelector("textarea");
    input?.focus();
    input?.setSelectionRange(input.value.length, input.value.length);
    return () => node.close();
  }, []);

  async function submit(event: FormEvent) {
    event.preventDefault();
    event.stopPropagation();
    if (busy) return;
    const text = savedHawalaNote(note, source ?? { number: "" });
    if (!text) return setError("required");
    if (text === entry.note) return onClose();
    setBusy(true);
    setError(null);
    const problem = await saveNote({ ledger, refresh: onRefresh }, entry, text);
    if (problem) {
      setError(problem);
      return setBusy(false);
    }
    if (chosen) rememberHawalaNoteLanguage(ledger.vault_id, chosen);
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
            source={source}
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
export function HawalaAccountNotes({ ledger, hawala }: { ledger: WebLedger; hawala: string }) {
  const { lang } = useI18n();
  const tools = useContext(HawalaNoteAccess);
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
                <HawalaNoteLanguage entry={entry} />
              </span>
              {tools && (
                <button
                  type="button"
                  className="workspace-icon-button"
                  aria-label={`${t.edit} · ${name}`}
                  title={t.edit}
                  onClick={() => tools.edit(entry)}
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
