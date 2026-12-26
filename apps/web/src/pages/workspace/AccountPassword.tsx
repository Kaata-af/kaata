import { useState } from "react";
import { useI18n } from "../../lib/i18n";
import { WebApiError, type WebSession } from "../../lib/web-auth";
import { newWebPasswordProblem, normalizeWebEmailAddress } from "../../lib/web-email-rules";
import {
  changeWebPassword,
  createWebPassword,
  isUnanswered,
  startWebPassword,
} from "../../lib/web-security";
import { MailedCode, WithEmail } from "./AccountCodes";
import type { Confirmed } from "./AccountConfirm";
import { emailAuthCopy, passwordMessage } from "./email-auth-copy";
import { FormDialog } from "./FormDialog";
import { PasswordField } from "./PasswordInput";
import { securityCopy, securityError } from "./security-copy";
import { useMailedCode } from "./use-mailed-code";
import { useRequest } from "./use-request";
import { Notice } from "./WorkspaceUI";

type Dialog = { session: WebSession; confirmed: Confirmed; onClose: () => void };

/** The account's first password: a code to its address, then the password. */
export function CreatePassword({
  session,
  setupEmail,
  confirmed,
  onSaved,
  onClose,
}: Dialog & {
  setupEmail?: string;
  onSaved: (email: string) => void;
}) {
  const { lang } = useI18n();
  const c = securityCopy[lang];
  const mail = emailAuthCopy[lang];
  const mailed = useMailedCode(session.account_id, "password-code");
  // The account may be read again while this is open.
  const [own] = useState(setupEmail);
  const [email, setEmail] = useState(own ?? mailed.email);
  const [code, setCode] = useState("");
  const [password, setPassword] = useState("");
  const [renaming, setRenaming] = useState(false);
  const { busy, error, setError, run } = useRequest(
    (cause) => securityError(cause, lang),
    () => setCode(""),
  );
  const sent = !!mailed.next && !renaming && (!own || own === mailed.email);
  const send = () =>
    run(async () => {
      const address = own ?? normalizeWebEmailAddress(email);
      await mailed.send(address, () =>
        confirmed(() => startWebPassword(session, lang, own ? undefined : address)),
      );
      setRenaming(false);
    });

  function submit() {
    if (!sent) return void send();
    const problem = newWebPasswordProblem(password);
    if (problem) return setError(passwordMessage(mail, problem));
    void run(
      async () => {
        const address = await confirmed(() => createWebPassword(session, { code, password, lang }));
        mailed.forget();
        onSaved(address);
      },
      (cause) => (isUnanswered(cause) ? c.unsurePassword : securityError(cause, lang)),
    );
  }

  return (
    <FormDialog
      title={c.setPassword}
      submit={sent ? c.savePassword : mail.sendCode}
      step={sent ? "code" : "address"}
      busy={busy}
      disabled={sent ? code.length < 6 || !password : !email.trim()}
      error={error}
      onSubmit={submit}
      onClose={onClose}
    >
      <fieldset>
        {sent ? (
          <>
            <p className="workspace-dialog-description">
              <WithEmail text={c.codeSent} email={mailed.email} />
            </p>
            {!own && (
              <button
                type="button"
                className="workspace-inline-link account-other-way"
                disabled={busy}
                onClick={() => {
                  setCode("");
                  setError("");
                  setEmail(mailed.email);
                  setRenaming(true);
                }}
              >
                {mail.changeEmail}
              </button>
            )}
            <MailedCode
              value={code}
              onChange={setCode}
              next={mailed.next}
              again={mailed.again}
              busy={busy}
              onSend={() => void send()}
            />
            <NewPassword email={mailed.email} value={password} onChange={setPassword} />
          </>
        ) : own ? (
          <p className="workspace-dialog-description">
            <WithEmail text={c.mailTo} email={own} />
          </p>
        ) : (
          <label>
            {mail.email}
            <input
              type="text"
              inputMode="email"
              autoComplete="email"
              autoCapitalize="none"
              spellCheck={false}
              dir="ltr"
              value={email}
              onChange={(event) => setEmail(event.target.value)}
            />
            <small>{c.emailHelp}</small>
          </label>
        )}
      </fieldset>
    </FormDialog>
  );
}

export function ChangePassword({
  session,
  email,
  note,
  confirmed,
  onSaved,
  onClose,
}: Dialog & { email: string; note?: string; onSaved: () => void }) {
  const { lang } = useI18n();
  const c = securityCopy[lang];
  const [current, setCurrent] = useState("");
  const [password, setPassword] = useState("");
  const { busy, error, setError, run } = useRequest((cause) => {
    if (isUnanswered(cause)) return c.unsurePassword;
    const text = securityError(cause, lang);
    return cause instanceof WebApiError && cause.code === "wrong_password"
      ? `${text} ${c.forgotPassword.replace("{email}", () => `\u2066${email}\u2069`)}`
      : text;
  });

  function submit() {
    const problem = newWebPasswordProblem(password);
    if (problem) return setError(passwordMessage(emailAuthCopy[lang], problem));
    void run(async () => {
      await confirmed(() => changeWebPassword(session, { current, password, lang }));
      onSaved();
    });
  }

  return (
    <FormDialog
      title={c.changePassword}
      submit={c.savePassword}
      busy={busy}
      disabled={!current || !password}
      error={error}
      onSubmit={submit}
      onClose={onClose}
    >
      <fieldset>
        <PasswordField
          label={c.currentPassword}
          autoComplete="current-password"
          value={current}
          onChange={(event) => setCurrent(event.target.value)}
        />
        <NewPassword email={email} value={password} onChange={setPassword} />
        <p className="workspace-dialog-description">{c.signsOutOthers}</p>
        {note && <Notice>{note}</Notice>}
      </fieldset>
    </FormDialog>
  );
}

function NewPassword({
  email,
  value,
  onChange,
}: {
  email: string;
  value: string;
  onChange: (password: string) => void;
}) {
  const { lang } = useI18n();
  const mail = emailAuthCopy[lang];
  const problem = newWebPasswordProblem(value);
  return (
    <>
      <PasswordField
        label={securityCopy[lang].newPassword}
        help={
          problem === "digits" || problem === "too_short"
            ? passwordMessage(mail, problem)
            : mail.passwordUnique
        }
        autoComplete="new-password"
        value={value}
        onChange={(event) => onChange(event.target.value)}
      />
      {/* Tells the browser's password manager which sign-in this is. */}
      <input type="text" autoComplete="username" value={email} readOnly hidden />
    </>
  );
}
