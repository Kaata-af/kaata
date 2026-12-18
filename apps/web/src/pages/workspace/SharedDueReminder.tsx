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
import { Icon } from "./WorkspaceUI";

type Props = {
  tab: WebTab;
  disabled: boolean;
  firstEntryID: string;
  throughSeq: number;
  onOfferChecked: () => void;
  date: (stamp: number) => string;
  mutate: (work: (signal: AbortSignal) => Promise<unknown>) => Promise<boolean>;
};

export function SharedDueReminder({
  tab,
  disabled,
  firstEntryID,
  throughSeq,
  onOfferChecked,
  date,
  mutate,
}: Props) {
  const { lang } = useI18n();
  const c = sharedTalliesCopy[lang];
  const identity = useRef(getWebSession());
  const [snapshot, setSnapshot] = useState<{ tab: WebTab; state: WebDueReminder } | null>(null);
  const [refresh, setRefresh] = useState(0);
  const [offer, setOffer] = useState("");
  const [draft, setDraft] = useState<{
    initial: WebDueReminder;
    fromOffer: boolean;
    value: string;
  } | null>(null);
  const [invalid, setInvalid] = useState(false);

  // Keep this optional read separate from the tally save. Older servers can
  // still load and update shared accounts without the reminder endpoint.
  useEffect(() => {
    if (!isSameWebSession(getWebSession(), identity.current)) return;
    const controller = new AbortController();
    void fetchWebDueReminder(tab, controller.signal)
      .then((result) => {
        if (!controller.signal.aborted && isSameWebSession(getWebSession(), identity.current))
          setSnapshot({ tab, state: result });
      })
      .catch(() => {
        if (!controller.signal.aborted) setSnapshot(null);
      });
    return () => controller.abort();
  }, [tab, refresh]);

  const state =
    snapshot?.tab === tab && isSameWebSession(getWebSession(), identity.current)
      ? snapshot.state
      : null;
  const reminder = state?.reminder;
  const entryID = reminder?.entry_id ?? state?.suggested_entry_id;
  const canSet = !!(tab.access?.append && state?.can_set && entryID);
  // Older reminder endpoints do not report offer metadata. An explicit null
  // from an updated endpoint means the server rejected the automatic offer.
  const offerEntryID =
    state?.offer_chapter_seq !== undefined && state.offer_chapter_seq !== throughSeq
      ? null
      : state?.offer_entry_id === undefined
        ? state?.suggested_entry_id
        : state.offer_entry_id;
  useEffect(() => {
    if (!state || !firstEntryID || disabled) return;
    // Consume the save even when the offer is suppressed. A later refresh,
    // cancellation or end of the cooldown must never bring it back.
    onOfferChecked();
    const session = identity.current;
    if (
      canSet &&
      !reminder &&
      firstEntryID === offerEntryID &&
      session &&
      isSameWebSession(getWebSession(), session) &&
      claimSharedDueOffer(session.account_id, tab.id, throughSeq)
    )
      setOffer(firstEntryID);
  }, [
    state,
    firstEntryID,
    disabled,
    onOfferChecked,
    canSet,
    reminder,
    offerEntryID,
    tab.id,
    throughSeq,
  ]);
  useEffect(() => {
    if (offer && state && (!canSet || reminder || offerEntryID !== offer)) setOffer("");
  }, [offer, state, canSet, reminder, offerEntryID]);

  if (!state || (!reminder && !canSet)) return null;
  const stale =
    !!draft &&
    (!canSet ||
      draft.initial.reminder?.due_at_ms !== reminder?.due_at_ms ||
      (draft.initial.reminder?.entry_id ?? draft.initial.suggested_entry_id) !==
        (draft.fromOffer ? offerEntryID : entryID));
  const prompt = canSet && !reminder && offer === offerEntryID;
  const notificationHelp =
    state.your_push_ready === false && state.other_push_ready === true
      ? c.dueNotificationsYou
      : state.your_push_ready === true && state.other_push_ready === false
        ? c.dueNotificationsPeer
        : state.your_push_ready === true && state.other_push_ready === true
          ? null
          : c.dueNotificationsBoth;

  function startDraft(fromOffer: boolean) {
    if (!state) return;
    const time = reminder?.due_at_ms;
    setDraft({
      initial: fromOffer && offerEntryID ? { ...state, suggested_entry_id: offerEntryID } : state,
      fromOffer,
      value: time ? `${localDateValue(time)}T${localTimeValue(time)}` : "",
    });
    setOffer("");
    setInvalid(false);
  }
  async function change(initial: WebDueReminder, dueAt: number | null) {
    if (disabled) return;
    try {
      if (await mutate((signal) => changeWebDueReminder(tab, initial, dueAt, signal))) {
        setDraft(null);
      }
    } catch {
      // The parent displays the mutation failure. Re-read the peer's choice
      // after a conflict rather than retrying against a new expected time.
      setSnapshot(null);
      setRefresh((value) => value + 1);
    }
  }

  if (!draft) {
    if (prompt) {
      return (
        <section className="shared-due-offer" aria-label={c.dueOffer}>
          <span className="shared-due-icon">
            <Icon name="bell" />
          </span>
          <div role="status">
            <h4>{c.dueOffer}</h4>
            <p>{c.dueOfferHelp}</p>
          </div>
          <div className="shared-actions">
            <Button
              type="button"
              size="sm"
              variant="brand"
              disabled={disabled}
              onClick={() => startDraft(true)}
            >
              {c.duePickDate}
            </Button>
            <Button type="button" size="sm" variant="ghost" onClick={() => setOffer("")}>
              {c.dueSkip}
            </Button>
          </div>
        </section>
      );
    }
    return (
      <div className="shared-actions shared-due">
        {reminder && (
          <span>
            {c.dueTitle} · {date(reminder.due_at_ms)}
          </span>
        )}
        {canSet && (
          <Button
            type="button"
            size="sm"
            variant="ghost"
            disabled={disabled}
            onClick={() => startDraft(false)}
          >
            {reminder ? c.edit : c.dueChoose}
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
        {reminder && state.your_push_ready === false && (
          <p className="shared-notice shared-due-setup">{c.dueNotificationsYou}</p>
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
      <h4>{c.dueTitle}</h4>
      <p className="shared-notice">{c.dueHelp}</p>
      {notificationHelp && <p className="shared-notice">{notificationHelp}</p>}
      <label>
        {c.date}
        <Input
          type="datetime-local"
          dir="ltr"
          required
          autoFocus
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
