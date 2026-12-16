import { useEffect, useRef, useState } from "react";
import { Button } from "../../components/ui/button";
import { Input } from "../../components/ui/input";
import { useI18n } from "../../lib/i18n";
import { getWebSession, isSameWebSession } from "../../lib/web-auth";
import {
  changeWebDueReminder,
  fetchWebDueReminder,
  type WebDueReminder,
  type WebTab,
} from "../../lib/web-tabs";
import { localDateValue, localTimeValue } from "./model";
import { sharedTalliesCopy } from "./shared-tallies-copy";
import { claimSharedDueOffer, sharedDueTimestamp } from "./shared-tallies-model";

type Props = {
  tab: WebTab;
  disabled: boolean;
  firstEntryID: string;
  onOfferChecked: () => void;
  date: (stamp: number) => string;
  mutate: (work: (signal: AbortSignal) => Promise<unknown>) => Promise<boolean>;
};

export function SharedDueReminder({
  tab,
  disabled,
  firstEntryID,
  onOfferChecked,
  date,
  mutate,
}: Props) {
  const { lang } = useI18n();
  const c = sharedTalliesCopy[lang];
  const identity = useRef(getWebSession());
  const [state, setState] = useState<WebDueReminder | null>(null);
  const [refresh, setRefresh] = useState(0);
  const [offer, setOffer] = useState("");
  const [draft, setDraft] = useState<{ initial: WebDueReminder; value: string } | null>(null);
  const [invalid, setInvalid] = useState(false);

  // Keep this optional read separate from the tally save. Older servers can
  // still load and update shared accounts without the reminder endpoint.
  useEffect(() => {
    if (!isSameWebSession(getWebSession(), identity.current)) return;
    const controller = new AbortController();
    void fetchWebDueReminder(tab, controller.signal)
      .then(setState)
      .catch(() => {
        if (!controller.signal.aborted) setState(null);
      });
    return () => controller.abort();
  }, [tab, refresh]);

  const reminder = state?.reminder;
  const entryID = reminder?.entry_id ?? state?.suggested_entry_id;
  const canSet = !!(tab.access?.append && state?.can_set && entryID);
  useEffect(() => {
    if (!state || !firstEntryID || disabled) return;
    // Consume the save even when the offer is suppressed. A later refresh,
    // cancellation or end of the cooldown must never bring it back.
    onOfferChecked();
    const session = identity.current;
    if (
      canSet &&
      !reminder &&
      firstEntryID === entryID &&
      session &&
      isSameWebSession(getWebSession(), session) &&
      claimSharedDueOffer(session.account_id)
    )
      setOffer(firstEntryID);
  }, [state, firstEntryID, disabled, onOfferChecked, canSet, reminder, entryID]);

  if (!state || (!reminder && !canSet)) return null;
  const stale =
    !!draft &&
    (!canSet ||
      draft.initial.reminder?.due_at_ms !== reminder?.due_at_ms ||
      (draft.initial.reminder?.entry_id ?? draft.initial.suggested_entry_id) !== entryID);
  const prompt = canSet && !reminder && offer === entryID;
  async function change(initial: WebDueReminder, dueAt: number | null) {
    if (disabled) return;
    try {
      if (await mutate((signal) => changeWebDueReminder(tab, initial, dueAt, signal))) {
        setDraft(null);
      }
    } catch {
      // The parent displays the mutation failure. Re-read the peer's choice
      // after a conflict rather than retrying against a new expected time.
      setRefresh((value) => value + 1);
    }
  }

  if (!draft) {
    return (
      <div className="shared-actions shared-due">
        {prompt && <span role="status">{c.dueOffer}</span>}
        {reminder && (
          <span>
            {c.dueTitle} · {date(reminder.due_at_ms)}
          </span>
        )}
        {canSet && (
          <Button
            type="button"
            size="sm"
            variant={prompt ? "outline" : "ghost"}
            disabled={disabled}
            onClick={() => {
              const time = reminder?.due_at_ms;
              setDraft({
                initial: state,
                value: time ? `${localDateValue(time)}T${localTimeValue(time)}` : "",
              });
              setOffer("");
              setInvalid(false);
            }}
          >
            {reminder ? c.edit : c.dueChoose}
          </Button>
        )}
        {prompt && (
          <Button type="button" size="sm" variant="ghost" onClick={() => setOffer("")}>
            {c.dueSkip}
          </Button>
        )}
        {reminder && state.can_cancel && (
          <Button
            type="button"
            size="sm"
            variant="ghost"
            disabled={disabled}
            onClick={() => void change(state, null)}
          >
            {c.dueStop}
          </Button>
        )}
      </div>
    );
  }

  return (
    <form
      className="shared-entry-form"
      onSubmit={(event) => {
        event.preventDefault();
        if (disabled || stale) return;
        const stamp = sharedDueTimestamp(draft.value);
        if (stamp == null) setInvalid(true);
        else void change(draft.initial, stamp);
      }}
    >
      <h4>
        {c.dueTitle} · {tab.currency}
      </h4>
      <p className="shared-notice">{c.dueHelp}</p>
      <label>
        {c.date}
        <Input
          type="datetime-local"
          dir="ltr"
          required
          min={`${localDateValue()}T${localTimeValue()}`}
          disabled={disabled || stale}
          value={draft.value}
          onChange={(event) => {
            setDraft({ ...draft, value: event.target.value });
            setInvalid(false);
          }}
        />
      </label>
      {(invalid || stale) && (
        <p className="shared-error" role="alert">
          {stale ? c.dueChanged : c.dueFuture}
        </p>
      )}
      <div className="shared-actions">
        <Button type="submit" variant="brand" disabled={disabled || stale}>
          {c.dueSave}
        </Button>
        <Button type="button" variant="ghost" disabled={disabled} onClick={() => setDraft(null)}>
          {c.cancel}
        </Button>
      </div>
    </form>
  );
}
