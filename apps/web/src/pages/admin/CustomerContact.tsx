import { useState } from "react";
import { WhatsAppGlyph } from "../../components/WhatsApp";
import { openWhatsApp } from "../../lib/whatsapp";
import {
  customerURL,
  useCustomer,
  useCustomerChange,
  useCustomerMessages,
  type CustomerPerson,
} from "./customers";
import { ago, dayFromNow, shortDay } from "./format";
import { Dialog } from "./kit/parts";
import {
  fillMessage,
  MESSAGE_LANGS,
  messageLang,
  messageTemplate,
  personName,
  type MessageFacts,
  type MessageKind,
  type MessageLang,
} from "./messages";

export type Contact = {
  id: string;
  person: CustomerPerson;
  kind: MessageKind;
  facts?: MessageFacts;
  /** The Today task that is finished once the message is on its way. */
  task?: string;
};

/** Write to a customer, plan when to come back, and see what was said before. */
export function CustomerContact({ contact, onClose }: { contact: Contact; onClose: () => void }) {
  const { id, person, kind, facts, task } = contact;
  const own = useCustomerMessages().data;
  const history = useCustomer(id).data;
  const change = useCustomerChange();
  const [lang, setLang] = useState<MessageLang | null>(null);
  const [edited, setEdited] = useState<string | null>(null);
  const [day, setDay] = useState(person.follow_up_on);
  const [reason, setReason] = useState(person.follow_up_reason);
  const [note, setNote] = useState("");
  const language = lang ?? messageLang(person.locale, own?.lang);
  const text =
    edited ??
    fillMessage(
      messageTemplate(kind, language, own?.messages),
      { name: personName(person), ...facts },
      language,
    );
  const send = () => {
    void openWhatsApp({ phone: person.phone, text });
    change.mutate({ do: "note", id, kind: "whatsapp", body: text });
    if (task) change.mutate({ do: "task", key: task, id, action: "done" });
  };
  return (
    <Dialog
      title={personName(person) || person.email || "Customer"}
      sub={
        <a className="ka-link" href={customerURL(id)} onClick={onClose}>
          <bdi>{person.phone || person.email}</bdi> · Open customer
        </a>
      }
      onClose={onClose}
    >
      <div className="ka-dialog-body">
        {person.phone ? (
          <div className="grid gap-2">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <label className="font-medium" htmlFor="contact-text">
                WhatsApp message
              </label>
              <div className="ka-chips">
                {MESSAGE_LANGS.map((option) => (
                  <button
                    key={option.value}
                    type="button"
                    className="ka-chip"
                    aria-pressed={option.value === language}
                    onClick={() => {
                      setLang(option.value);
                      setEdited(null);
                    }}
                  >
                    {option.label}
                  </button>
                ))}
              </div>
            </div>
            <textarea
              id="contact-text"
              className="ka-input"
              dir="auto"
              rows={6}
              maxLength={2000}
              value={text}
              onChange={(event) => setEdited(event.target.value)}
            />
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="ka-muted">
                {person.messaged_at ? `Last message ${ago(person.messaged_at)}` : "No message yet"}
              </span>
              <button
                type="button"
                className="ka-btn"
                data-look="primary"
                disabled={!text.trim()}
                onClick={send}
              >
                <WhatsAppGlyph /> Open WhatsApp
              </button>
            </div>
          </div>
        ) : (
          <p className="ka-muted">This customer has no phone number in Kaata.</p>
        )}
        <form
          className="grid gap-2"
          onSubmit={(event) => {
            event.preventDefault();
            change.mutate({ do: "follow-up", id, due_on: day, reason });
          }}
        >
          <label className="font-medium" htmlFor="contact-day">
            Follow up
          </label>
          <div className="ka-chips">
            {(
              [
                ["Tomorrow", 1],
                ["In 3 days", 3],
                ["Next week", 7],
              ] as const
            ).map(([label, days]) => (
              <button
                key={days}
                type="button"
                className="ka-chip"
                aria-pressed={day === dayFromNow(days)}
                onClick={() => setDay(dayFromNow(days))}
              >
                {label}
              </button>
            ))}
          </div>
          <div className="flex flex-wrap gap-2">
            <input
              id="contact-day"
              type="date"
              className="ka-input"
              style={{ width: 160 }}
              min={dayFromNow(0)}
              value={day}
              onChange={(event) => setDay(event.target.value)}
            />
            <input
              aria-label="What about?"
              placeholder="What about?"
              dir="auto"
              className="ka-input min-w-0 flex-1"
              maxLength={240}
              value={reason}
              onChange={(event) => setReason(event.target.value)}
            />
            <button
              type="submit"
              className="ka-btn"
              disabled={
                change.isPending ||
                (day === person.follow_up_on && reason === person.follow_up_reason)
              }
            >
              {day || !person.follow_up_on ? "Save" : "Remove"}
            </button>
          </div>
        </form>
        <form
          className="grid gap-2"
          onSubmit={(event) => {
            event.preventDefault();
            change.mutate(
              { do: "note", id, kind: "note", body: note },
              { onSuccess: () => setNote("") },
            );
          }}
        >
          <label className="font-medium" htmlFor="contact-note">
            Notes
          </label>
          <div className="flex gap-2">
            <input
              id="contact-note"
              className="ka-input min-w-0 flex-1"
              dir="auto"
              placeholder="What did they say?"
              maxLength={2000}
              value={note}
              onChange={(event) => setNote(event.target.value)}
            />
            <button type="submit" className="ka-btn" disabled={change.isPending || !note.trim()}>
              Add
            </button>
          </div>
          {!!history?.notes.length && (
            <ul className="grid max-h-56 gap-2 overflow-y-auto">
              {history.notes.map((item) => (
                <li key={item.id}>
                  <p dir="auto" className="line-clamp-3">
                    {item.body}
                  </p>
                  <span className="ka-muted text-xs">
                    {item.kind === "whatsapp"
                      ? "WhatsApp · "
                      : item.kind === "done"
                        ? "Followed up · "
                        : ""}
                    {shortDay(item.created_at)}
                  </span>
                </li>
              ))}
            </ul>
          )}
        </form>
        {change.error && (
          <p role="alert" className="ka-notice" data-tone="problem">
            This was not saved. {change.error.message}
          </p>
        )}
      </div>
    </Dialog>
  );
}
