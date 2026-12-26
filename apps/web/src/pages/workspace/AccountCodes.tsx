import { useId, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { Input } from "../../components/ui/input";
import { useI18n } from "../../lib/i18n";
import { normalizeWebEmailCode } from "../../lib/web-email-rules";
import { emailAuthCopy } from "./email-auth-copy";
import { secondStepCopy, waitTime } from "./second-step-copy";
import { useSecondsUntil } from "./use-request";
import "./AccountCodes.css";

/** A sentence with an address in it, which keeps its own direction. */
export function WithEmail({ text, email }: { text: string; email: string }) {
  const [before, after] = text.split("{email}");
  return (
    <>
      {before}
      <bdi dir="ltr" className="account-address">
        {email}
      </bdi>
      {after}
    </>
  );
}

/** Six digits, or a recovery code with letters. */
export function CodeField({
  label,
  help,
  letters,
  value,
  onChange,
  children,
}: {
  label: string;
  help?: string;
  letters?: boolean;
  value: string;
  onChange: (code: string) => void;
  children?: ReactNode;
}) {
  const id = useId();
  const field = useRef<HTMLInputElement>(null);
  const filled = useRef(false);
  // A code that was refused is taken out, and the next one is typed at once.
  useLayoutEffect(() => {
    if (filled.current && !value) field.current?.focus({ preventScroll: true });
    filled.current = !!value;
  }, [value]);
  return (
    <div className="account-code">
      <label htmlFor={id}>{label}</label>
      <Input
        ref={field}
        id={id}
        className="account-code-input"
        dir="ltr"
        inputMode={letters ? "text" : "numeric"}
        autoComplete={letters ? "off" : "one-time-code"}
        autoCapitalize={letters ? "characters" : "none"}
        spellCheck={false}
        maxLength={letters ? 24 : undefined}
        aria-describedby={help ? `${id}-help` : undefined}
        value={value}
        onChange={(event) =>
          onChange(letters ? event.target.value : normalizeWebEmailCode(event.target.value))
        }
      />
      {help && <small id={`${id}-help`}>{help}</small>}
      {children}
    </div>
  );
}

/** The code that was mailed, and a way to get another one at `next`. */
export function MailedCode({
  value,
  onChange,
  next,
  again,
  busy,
  onSend,
}: {
  value: string;
  onChange: (code: string) => void;
  next: number;
  /** Another one was mailed. */
  again: boolean;
  busy: boolean;
  onSend: () => void;
}) {
  const { lang } = useI18n();
  const mail = emailAuthCopy[lang];
  const wait = useSecondsUntil(next);
  return (
    <CodeField label={mail.code} help={mail.codeHint} value={value} onChange={onChange}>
      <button type="button" disabled={busy || wait > 0} onClick={onSend}>
        {wait > 0
          ? secondStepCopy[lang].newCodeIn.replace("{time}", waitTime(wait, lang))
          : mail.resend}
      </button>
      <span role="status">{again ? mail.codeResent : ""}</span>
    </CodeField>
  );
}

/** A code from the authenticator app or, without that phone, a recovery code. */
export function AuthenticatorCode({
  value,
  onChange,
  onSwitch,
}: {
  value: string;
  onChange: (code: string) => void;
  /** The other kind of code is asked for. */
  onSwitch: () => void;
}) {
  const { lang } = useI18n();
  const c = secondStepCopy[lang];
  const [recovery, setRecovery] = useState(false);
  const holder = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    holder.current?.querySelector("input")?.focus();
  }, [recovery]);
  return (
    <div ref={holder}>
      <CodeField
        // A new field, so that a phone also opens the right keyboard.
        key={String(recovery)}
        letters={recovery}
        label={recovery ? c.recoveryCode : c.appCode}
        help={recovery ? c.recoveryCodeHelp : c.appCodeHelp}
        value={value}
        onChange={onChange}
      >
        <button
          type="button"
          onClick={() => {
            onChange("");
            onSwitch();
            setRecovery(!recovery);
          }}
        >
          {recovery ? c.useApp : c.useRecovery}
        </button>
      </CodeField>
    </div>
  );
}
