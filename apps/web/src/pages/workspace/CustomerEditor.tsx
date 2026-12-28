// "Edit or remove": the name, the number, where a settled customer stands, and the
// way off the list. What is asked before that takes the place of the form.
import { useRef, useState } from "react";
import { useI18n } from "../../lib/i18n";
import { useCustomerNumber } from "./CustomerNumber";
import {
  hasPendingWebWrite,
  setWebCustomerNumber,
  updateWebPerson,
  type WebLedger,
  type WebPerson,
} from "../../lib/web-ledger";
import { workspaceCopy } from "./copy";
import type { RemovalQuestion } from "./customer-removal";
import { asciiDigits } from "./model";
import { QuestionFrame } from "./QuestionStep";
import { TallyDialog } from "./TallyFields";
import { shortName, useTallyWords } from "./tally-words";
import { mutationError } from "./WorkspaceModal";

export function CustomerEditor({
  ledger,
  person,
  canEdit,
  leave,
  question,
  keepSettled,
  onKeepSettled,
  onLeave,
  onSaved,
  onUnsure,
  onClose,
}: {
  ledger: WebLedger;
  person: WebPerson;
  /** Name and number. Without it only the list can be changed. */
  canEdit: boolean;
  leave: "remove" | "hide" | null;
  /** Null when nothing was ever written with them. */
  question: RemovalQuestion | null;
  keepSettled: boolean;
  /** False when this browser could not keep it. */
  onKeepSettled?: (keep: boolean) => boolean;
  /** Takes them off the list and says so. Throws when it did not work. */
  onLeave: () => Promise<void>;
  onSaved: () => void;
  /** The save got no answer, and the page offers to check it. */
  onUnsure: () => void;
  onClose: () => void;
}) {
  const { lang } = useI18n();
  const c = workspaceCopy[lang];
  const words = useTallyWords();
  const [name, setName] = useState(person.name);
  const [phone, setPhone] = useState(person.phone_e164 ?? "");
  const [keep, setKeep] = useState(keepSettled);
  /** As it was when it opened. */
  const [asking, setAsking] = useState<RemovalQuestion | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [asked, setAsked] = useState("");
  const working = useRef(false);

  const number = asciiDigits(phone).replace(/[\s()-]/g, "");
  const renamed = name.trim() !== person.name || (number || null) !== (person.phone_e164 ?? null);
  const customerNumber = useCustomerNumber(canEdit ? ledger : null, person);
  const changed = (canEdit && renamed) || customerNumber.changed || keep !== keepSettled;

  async function run(work: () => Promise<void>, failed: (text: string) => void) {
    if (working.current) return;
    working.current = true;
    setBusy(true);
    failed("");
    try {
      await work();
    } catch (cause) {
      if (hasPendingWebWrite()) return onUnsure();
      failed(mutationError(cause, c));
    } finally {
      working.current = false;
      setBusy(false);
    }
  }
  const save = () =>
    run(async () => {
      if (customerNumber.invalid) return;
      if (canEdit && renamed) {
        if (!name.trim()) throw new Error(c.nameRequired);
        if (number && !/^\+[1-9]\d{6,14}$/.test(number)) throw new Error(c.phoneInvalid);
        await updateWebPerson(ledger, person, { name: name.trim(), phone_e164: number || null });
      }
      if (customerNumber.changed && customerNumber.original)
        await setWebCustomerNumber(ledger, customerNumber.original, customerNumber.value);
      if (keep !== keepSettled && !onKeepSettled?.(keep)) return setError(words.edit("failed"));
      onSaved();
    }, setError);
  const go = (failed: (text: string) => void) => () => void run(onLeave, failed);

  return (
    <TallyDialog
      title={words.edit("editCustomer")}
      submit={customerNumber.submit ?? words.edit("save")}
      ready={changed && !customerNumber.invalid}
      busy={busy}
      touched={changed}
      line={
        error ? { text: error, alert: true } : { text: changed ? "" : words.edit("unchanged") }
      }
      remove={
        leave && {
          label: words.edit(leave === "hide" ? "hide" : "removeFromList"),
          icon: "box",
          quiet: true,
          asks: !!question,
          onPress: question ? () => setAsking(question) : go(setError),
        }
      }
      cover={
        asking
          ? (titleId) => (
              <QuestionFrame
                {...asking}
                keep={words.edit("keep")}
                red={false}
                titleId={titleId}
                busy={busy}
                error={asked}
                onKeep={() => {
                  setAsked("");
                  setAsking(null);
                }}
                onConfirm={go(setAsked)}
              />
            )
          : undefined
      }
      onSubmit={() => void save()}
      onBack={() => {
        setAsked("");
        setAsking(null);
      }}
      onClose={onClose}
    >
      {canEdit && (
        <>
          <label>
            {c.name}
            <input
              value={name}
              onChange={(event) => setName(event.target.value)}
              maxLength={120}
              autoComplete="off"
            />
          </label>
          <label>
            {c.phone}
            <input
              value={phone}
              onChange={(event) => setPhone(event.target.value)}
              maxLength={32}
              type="tel"
              dir="ltr"
              autoComplete="off"
              placeholder="+93"
            />
            <small>{c.phoneHintInput}</small>
          </label>
          {customerNumber.field}
        </>
      )}
      {onKeepSettled && (
        <label className="settings-switch">
          {words.edit("keepSettled")}
          <input
            type="checkbox"
            role="switch"
            className="workspace-switch"
            checked={keep}
            onChange={(event) => setKeep(event.target.checked)}
          />
        </label>
      )}
      {leave === "hide" && (
        <p className="tally-form-help">
          {words.edit("whyShared", { name: shortName(person.name) })}
        </p>
      )}
    </TallyDialog>
  );
}
