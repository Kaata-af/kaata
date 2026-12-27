import { useCallback, useRef, useState, type ReactNode } from "react";
import { useI18n } from "../../lib/i18n";
import { WebApiError, type WebSession } from "../../lib/web-auth";
import { hasPendingWebWrite } from "../../lib/web-ledger";
import { unsentWork } from "../../lib/web-outbox";
import { leaveWeb, UnsentWorkError, WebStoreUpgradeBlocked } from "../../lib/web-store";
import {
  confirmWebAccount,
  neededConfirmation,
  sendWebConfirmation,
  type WebConfirmation,
} from "../../lib/web-security";
import { AuthenticatorCode, MailedCode, WithEmail } from "./AccountCodes";
import { workspaceCopy } from "./copy";
import { emailAuthCopy } from "./email-auth-copy";
import { FormDialog } from "./FormDialog";
import { PasswordField } from "./PasswordInput";
import { NotConfirmed, securityCopy, securityError } from "./security-copy";
import { unsentWarning } from "./unsent-copy";
import { useMailedCode } from "./use-mailed-code";
import { useRequest } from "./use-request";

/** Makes a change to the account, asking first who it is when the server wants to know. */
export type Confirmed = <T>(change: () => Promise<T>) => Promise<T>;
type Question = {
  methods: WebConfirmation[];
  email?: string;
  answer: (confirmed: boolean) => void;
};

export function useConfirmation(session: WebSession): {
  confirmed: Confirmed;
  question: ReactNode;
} {
  const [asked, setAsked] = useState<Question | null>(null);
  // Two changes that wait at the same time get one answer.
  const open = useRef<Promise<boolean> | null>(null);
  const confirmed = useCallback(async <T,>(change: () => Promise<T>): Promise<T> => {
    for (;;) {
      try {
        return await change();
      } catch (cause) {
        const needed = neededConfirmation(cause);
        if (!needed) throw cause;
        open.current ??= new Promise<boolean>((answer) => setAsked({ ...needed, answer })).finally(
          () => {
            open.current = null;
            setAsked(null);
          },
        );
        if (!(await open.current)) throw new NotConfirmed();
      }
    }
  }, []);
  return { confirmed, question: asked && <ConfirmDialog session={session} {...asked} /> };
}

function ConfirmDialog({
  session,
  methods,
  email = "",
  answer,
}: Question & { session: WebSession }) {
  const { lang } = useI18n();
  const c = securityCopy[lang];
  const mail = emailAuthCopy[lang];
  const { next, again, send, forget } = useMailedCode(session.account_id, "confirm-code");
  // Without any of them, only a new sign-in shows who it is. A code that is
  // already in the mailbox comes first.
  const [method, setMethod] = useState<WebConfirmation | undefined>(
    next && methods.includes("email") ? "email" : methods[0],
  );
  const [value, setValue] = useState("");
  /** What leaving would lose, once the question names it. */
  const [lost, setLost] = useState<number>();
  const { busy, error, setError, run } = useRequest(
    (cause) => securityError(cause, lang),
    () => setValue(""),
  );
  const mailing = method === "email" && !next;
  const other = methods.find((name) => name !== method);

  const ask = (request: () => Promise<void>) =>
    void run(() =>
      request().catch((cause) => {
        // Something else shows who it is by now. The change itself says what.
        const moved =
          cause instanceof WebApiError && (cause.code === "mfa_required" || cause.status === 409);
        if (!moved) throw cause;
        forget();
        answer(true);
      }),
    );
  const mailCode = () => ask(() => send(email, () => sendWebConfirmation(session, lang)));

  function submit() {
    if (!method) {
      const unsent = unsentWork();
      if (lost === undefined && (hasPendingWebWrite() || unsent)) return setLost(unsent);
      return void run(
        () =>
          leaveWeb(lost).catch((cause) => {
            if (!(cause instanceof UnsentWorkError)) throw cause;
            setLost(cause.count);
          }),
        (cause) =>
          cause instanceof WebStoreUpgradeBlocked
            ? workspaceCopy[lang].closeOtherTab
            : securityError(cause, lang),
      );
    }
    if (mailing) return mailCode();
    ask(async () => {
      await confirmWebAccount(session, method, value);
      forget();
      answer(true);
    });
  }

  return (
    <FormDialog
      title={c.confirm}
      submit={
        method
          ? mailing
            ? mail.sendCode
            : c.confirmNow
          : lost !== undefined
            ? workspaceCopy[lang].signOutAnyway
            : c.signOut
      }
      step={`${method} ${mailing}`}
      busy={busy}
      disabled={!!method && !mailing && !value.trim()}
      error={error}
      onSubmit={submit}
      onClose={() => answer(false)}
    >
      <fieldset>
        <p className="workspace-dialog-description">
          {method === "password" ? (
            c.confirmPassword
          ) : method === "authenticator" ? (
            c.confirmAuthenticator
          ) : method ? (
            <WithEmail text={mailing ? c.confirmEmail : c.codeSent} email={email} />
          ) : (
            c.signInAgain
          )}
        </p>
        {lost !== undefined && (
          <p className="workspace-dialog-description" role="alert">
            {unsentWarning(lost, lang) || workspaceCopy[lang].signOutPending}
          </p>
        )}
        {method === "password" && (
          <PasswordField
            label={mail.password}
            autoComplete="current-password"
            value={value}
            onChange={(event) => setValue(event.target.value)}
          />
        )}
        {method === "email" && !mailing && (
          <MailedCode
            value={value}
            onChange={setValue}
            next={next}
            again={again}
            busy={busy}
            onSend={mailCode}
          />
        )}
        {method === "authenticator" && (
          <AuthenticatorCode value={value} onChange={setValue} onSwitch={() => setError("")} />
        )}
        {other && (
          <button
            type="button"
            className="workspace-inline-link account-other-way"
            disabled={busy}
            onClick={() => {
              setValue("");
              setError("");
              setMethod(other);
              if (other === "email" && !next) mailCode();
            }}
          >
            {other === "email" ? c.useEmail : c.usePassword}
          </button>
        )}
      </fieldset>
    </FormDialog>
  );
}
