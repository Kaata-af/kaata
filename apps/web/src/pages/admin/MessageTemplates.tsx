import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { useAdminDraft } from "./admin-navigation";
import { saveOutreachSetting, useAdminToken } from "./api";
import { customerMessagesKey, useCustomerMessages, type CustomerMessages } from "./customers";
import { Head, Loading, Segments } from "./kit/parts";
import {
  fillMessage,
  MESSAGE_KINDS,
  MESSAGE_LANGS,
  messageKey,
  messageTemplate,
  type MessageKind,
  type MessageLang,
} from "./messages";
import { ErrorCard } from "./ui";

const LANGUAGE_KEY = "pref.customer_lang";
const PREVIEW = {
  name: "Ahmad",
  day: "2026-12-30T12:00:00Z",
  amount_minor: 39000,
  invoice: "#1042",
  plan: "web_pro_monthly",
};
const LEAVE = "Leave message templates? Unsaved edits will be lost.";

export function MessageTemplates() {
  const token = useAdminToken();
  const client = useQueryClient();
  const query = useCustomerMessages();
  const [kind, setKind] = useState<MessageKind>("hello");
  const [lang, setLang] = useState<MessageLang>("fa");
  const [draft, setDraft] = useState<string | null>(null);
  const [preferred, setPreferred] = useState<CustomerMessages["lang"] | null>(null);
  const key = messageKey(kind, lang);
  const original = messageTemplate(kind, lang, query.data?.messages);
  const fallback = messageTemplate(kind, lang);
  const text = draft ?? original;
  const preference = preferred ?? query.data?.lang ?? "";
  const changed = text.trim() !== original;
  const languageChanged = preferred !== null && preferred !== query.data?.lang;

  const save = useMutation({
    mutationFn: ({ key, value }: { key: string; value: string }) =>
      saveOutreachSetting(token, key, value),
    onSuccess: async ({ key, value }) => {
      const cacheKey = customerMessagesKey(token);
      await client.cancelQueries({ queryKey: cacheKey });
      client.setQueryData<CustomerMessages | null>(cacheKey, (current) => {
        if (!current) return current;
        if (key === LANGUAGE_KEY) return { ...current, lang: value as CustomerMessages["lang"] };
        const messages = { ...current.messages };
        if (value) messages[key] = value;
        else delete messages[key];
        return { ...current, messages };
      });
      if (key === LANGUAGE_KEY) setPreferred(null);
      else setDraft(null);
    },
    onError: () => void query.refetch(),
  });
  useAdminDraft(changed || languageChanged || save.isPending, LEAVE);

  function select(next: () => void) {
    if (changed && !window.confirm("Discard the edits to this message?")) return;
    save.reset();
    setDraft(null);
    next();
  }

  return (
    <div className="ka-stack">
      <Head title="Message templates" />
      {query.isPending ? <Loading /> : query.isError || !query.data ? (
        <ErrorCard
          message="Message templates couldn’t be loaded."
          onRetry={() => void query.refetch()}
        />
      ) : (
        <div className="ka-admin-template-layout">
          <section className="ka-admin-setting" aria-labelledby="message-editor-title">
            <header>
              <h2 id="message-editor-title">Customer follow-up</h2>
              <p>Choose the message Today and customer pages start with when you open WhatsApp.</p>
            </header>
            <form onSubmit={(event) => {
              event.preventDefault();
              if (changed && text.trim() && !save.isPending) {
                save.mutate({ key, value: text.trim() === fallback ? "" : text.trim() });
              }
            }}>
              <div className="ka-admin-setting-fields">
                <label htmlFor="message-template-kind">Reason</label>
                <select
                  id="message-template-kind"
                  className="ka-input"
                  value={kind}
                  disabled={save.isPending}
                  onChange={(event) => {
                    const next = event.target.value as MessageKind;
                    select(() => setKind(next));
                  }}
                >
                  {MESSAGE_KINDS.map(({ id, label }) => <option key={id} value={id}>{label}</option>)}
                </select>
                <Segments
                  label="Message language"
                  value={lang}
                  options={MESSAGE_LANGS}
                  onChange={(next) => {
                    if (next !== lang && !save.isPending) select(() => setLang(next));
                  }}
                />
                <label htmlFor="message-template-text">Message</label>
                <textarea
                  id="message-template-text"
                  className="ka-input"
                  rows={6}
                  dir={lang === "en" ? "ltr" : "rtl"}
                  lang={lang}
                  maxLength={2000}
                  aria-describedby="message-template-fields"
                  disabled={save.isPending}
                  value={text}
                  onChange={(event) => {
                    save.reset();
                    setDraft(event.target.value);
                  }}
                />
                <p className="ka-muted" id="message-template-fields">
                  Available fields{" "}
                  {["name", "day", "amount", "invoice", "plan"].map((field) => (
                    <code key={field}>{`{${field}}`}</code>
                  ))}
                </p>
                <div className="ka-admin-template-preview">
                  <h3>Preview with sample details</h3>
                  <p lang={lang} dir={lang === "en" ? "ltr" : "rtl"}>
                    {fillMessage(text, PREVIEW, lang) || "Type a message to preview it."}
                  </p>
                </div>
              </div>
              <footer>
                <button
                  type="button"
                  className="ka-btn"
                  disabled={save.isPending || text === fallback}
                  onClick={() => {
                    save.reset();
                    setDraft(fallback);
                  }}
                >
                  Use default
                </button>
                <button type="submit" className="ka-btn" data-look="primary" disabled={!changed || !text.trim() || save.isPending}>
                  Save template
                </button>
              </footer>
            </form>
          </section>
          <section className="ka-admin-setting" aria-labelledby="message-language-title">
            <header>
              <h2 id="message-language-title">WhatsApp language</h2>
              <p>Choose the language that opens first. You can change it before you send a message.</p>
            </header>
            <form onSubmit={(event) => {
              event.preventDefault();
              if (languageChanged && !save.isPending) save.mutate({ key: LANGUAGE_KEY, value: preference });
            }}>
              <div className="ka-admin-setting-fields">
                <label htmlFor="message-language">Preferred language</label>
                <select
                  id="message-language"
                  className="ka-input"
                  value={preference}
                  disabled={save.isPending}
                  onChange={(event) => {
                    save.reset();
                    setPreferred(event.target.value as CustomerMessages["lang"]);
                  }}
                >
                  <option value="">Match customer’s app</option>
                  {MESSAGE_LANGS.map(({ value, label }) => <option key={value} value={value}>{label}</option>)}
                </select>
              </div>
              <footer>
                <button type="submit" className="ka-btn" disabled={!languageChanged || save.isPending}>
                  Save language
                </button>
              </footer>
            </form>
          </section>
          {(save.isError || save.isSuccess) && (
            <p className="ka-notice" role={save.isError ? "alert" : "status"} data-tone={save.isError ? "problem" : "plain"}>
              {save.isError ? save.error.message : "Saved."}
            </p>
          )}
        </div>
      )}
    </div>
  );
}
