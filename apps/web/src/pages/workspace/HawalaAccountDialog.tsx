import { useLayoutEffect, useRef, useState, type FormEvent } from "react";
import { useI18n } from "../../lib/i18n";
import { useCustomerNumber } from "./CustomerNumber";
import { hawalaWhatsAppPhone, type HawalaParty } from "../../lib/mobile-domain";
import {
  createWebPerson,
  hasPendingWebWrite,
  normalizeWebPhone,
  pendingWebPersonID,
  retryPendingWebWrite,
  WebLedgerError,
  type WebLedger,
  type WebPerson,
} from "../../lib/web-ledger";
import { isTransferAccount } from "../../lib/web-transfer";
import { workspaceCopy } from "./copy";
import { asciiDigits } from "./model";
import { mutationError } from "./WorkspaceModal";
import { Icon } from "./WorkspaceUI";

const copy = {
  en: {
    sender: "New sender account",
    recipient: "New recipient account",
    customer: "New customer",
    saleHint: "The customer stays in your Kaata even if you don’t finish the sale.",
    hint: "The account stays in your Kaata even if you cancel the hawala. Saving it won’t change any balances.",
    phone: "Use an Afghan mobile number or include the country code.",
    save: "Save and select",
    refresh: "Account saved. Refresh the account list to select it.",
  },
  fa: {
    sender: "حساب جدید فرستنده",
    recipient: "حساب جدید گیرنده",
    customer: "مشتری جدید",
    saleHint: "حتی اگر فروش را تمام نکنید، مشتری در کاتای شما می‌ماند.",
    hint: "حتی اگر حواله را لغو کنید، حساب در کاتای شما می‌ماند. ثبت حساب بیلانس را تغییر نمی‌دهد.",
    phone: "شمارهٔ موبایل افغانستان یا شماره با کد کشور را بنویسید.",
    save: "ثبت و انتخاب",
    refresh: "حساب ثبت شد. برای انتخاب آن، فهرست حساب‌ها را تازه کنید.",
  },
  ps: {
    sender: "د لېږونکي نوی حساب",
    recipient: "د اخیستونکي نوی حساب",
    customer: "نوی پېرېدونکی",
    saleHint: "که پلور بشپړ نه هم کړئ، پېرېدونکی مو په کاټه کې پاتې کېږي.",
    hint: "که حواله لغوه هم کړئ، حساب مو په کاټه کې پاتې کېږي. د حساب ثبتول بیلانس نه بدلوي.",
    phone: "د افغانستان د موبایل شمېره یا د هېواد له کوډ سره شمېره ولیکئ.",
    save: "ثبت او ټاکل",
    refresh: "حساب ثبت شو. د ټاکلو لپاره یې د حسابونو لړلیک تازه کړئ.",
  },
};

export type HawalaAccountSeed = Pick<HawalaParty, "name" | "phone" | "father_name">;

function accountPhone(phone: string) {
  const number = hawalaWhatsAppPhone(phone);
  return number ? "+" + number : phone.trim();
}

// Only the current walk-in may seed private details. A different search or
// replacing an existing account starts a new identity, even for namesakes.
export function hawalaAccountSeed(party: HawalaParty, query?: string): HawalaAccountSeed {
  const search = query?.trim() ?? "";
  if (!party.relationship_id && (query === undefined || search === party.name.trim())) {
    return {
      name: party.name.trim(),
      phone: accountPhone(party.phone),
      father_name: party.father_name,
    };
  }
  return /^[+0-9 ().-]+$/.test(asciiDigits(search))
    ? { name: "", phone: accountPhone(search) }
    : { name: search, phone: "" };
}

type Save = { id: string; pending: boolean };

export function HawalaAccountDialog({
  side,
  seed,
  ledger,
  canAdd,
  onRefresh,
  onClose,
  onSelect,
}: {
  side: "sender" | "recipient" | "customer";
  seed: HawalaAccountSeed;
  ledger: WebLedger;
  canAdd: boolean;
  onRefresh: () => Promise<void>;
  onClose: () => void;
  onSelect: (account: WebPerson) => void;
}) {
  const { lang } = useI18n();
  const t = copy[lang];
  const c = workspaceCopy[lang];
  const dialog = useRef<HTMLDialogElement>(null);
  const submitting = useRef(false);
  const [name, setName] = useState(seed.name);
  const [phone, setPhone] = useState(seed.phone);
  const [busy, setBusy] = useState(false);
  const [save, setSave] = useState<Save | null>(null);
  const customerNumber = useCustomerNumber(canAdd && !save ? ledger : null);
  const [error, setError] = useState("");

  useLayoutEffect(() => {
    const node = dialog.current!;
    node.showModal();
    node.querySelector("input")?.focus();
    return () => node.close();
  }, []);

  // The parent ledger must contain the confirmed relationship before the
  // hawala review can use it. A delayed read must never repeat the creation.
  useLayoutEffect(() => {
    if (!save || save.pending) return;
    const person = ledger.people.find((p) => p.relationship_id === save.id);
    if (person && isTransferAccount(person)) onSelect(person);
  }, [save, ledger.people, onSelect]);

  function dismiss() {
    if (!submitting.current) onClose();
  }

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (submitting.current || customerNumber.invalid || (!save && !canAdd)) return;
    if (!name.trim() || name.length > 100 || /[\p{Cc}\p{Cs}\u2028-\u202e\u2066-\u2069]/u.test(name))
      return setError(c.nameRequired);

    submitting.current = true;
    setBusy(true);
    setError("");
    try {
      const input = {
        name: name.trim(),
        phone_e164: normalizeWebPhone(accountPhone(phone)),
        ...customerNumber.forAdd,
      };
      try {
        if (save?.pending) await retryPendingWebWrite(save.id);
        const id = save?.id ?? (await createWebPerson(ledger, input));
        setSave({ id, pending: false });
      } catch (cause) {
        // A different tab can replace a pending batch, even with the same
        // name and phone. Never switch IDs partway through a retry.
        const pending = hasPendingWebWrite();
        const id = pending ? (save?.id ?? pendingWebPersonID(ledger, input)) : null;
        setSave(id ? { id, pending: true } : null);
        if (
          save?.pending ||
          pending ||
          (cause instanceof WebLedgerError && cause.code === "duplicate_phone")
        )
          await onRefresh();
        if (!id) setError(mutationError(cause, c));
        return;
      }
      await onRefresh();
    } catch (cause) {
      setError(mutationError(cause, c));
    } finally {
      submitting.current = false;
      setBusy(false);
    }
  }

  return (
    <dialog
      ref={dialog}
      className="workspace-dialog"
      data-editor="person"
      aria-labelledby="hawala-account-title"
      onCancel={(event) => {
        event.preventDefault();
        event.stopPropagation();
        dismiss();
      }}
    >
      <form onSubmit={submit}>
        <div className="workspace-dialog-heading">
          <h2 id="hawala-account-title">{t[side]}</h2>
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
        <fieldset disabled={busy || !!save}>
          <label>
            {c.name}
            <input
              required
              dir="auto"
              autoComplete="off"
              maxLength={100}
              value={name}
              onChange={(event) => {
                setName(event.target.value);
                setError("");
              }}
            />
          </label>
          <label>
            {c.phone}
            <input
              type="tel"
              dir="ltr"
              autoComplete="off"
              maxLength={32}
              placeholder="+93"
              value={phone}
              onChange={(event) => {
                setPhone(event.target.value);
                setError("");
              }}
            />
            <small>{t.phone}</small>
          </label>
          {customerNumber.field}
          <p className="workspace-dialog-description">
            {side === "customer" ? t.saleHint : t.hint}
          </p>
        </fieldset>
        {!busy && (save || error || !canAdd) && (
          <p className="workspace-form-error" role="alert">
            {save ? (save.pending ? c.pending : t.refresh) : error || c.forbidden}
          </p>
        )}
        <div className="workspace-dialog-footer">
          <button type="button" className="workspace-button" disabled={busy} onClick={dismiss}>
            {save ? c.close : c.cancel}
          </button>
          <button
            type="submit"
            className="workspace-button primary"
            disabled={busy || customerNumber.invalid || (!save && !canAdd)}
          >
            {busy ? c.saving : save ? c.retry : customerNumber.submit ?? t.save}
          </button>
        </div>
      </form>
    </dialog>
  );
}
