import { useState } from "react";
import { Button } from "../../components/ui/button";
import { useI18n } from "../../lib/i18n";
import { WebApiError, type WebSecondStep, type WebSession } from "../../lib/web-auth";
import { AuthenticatorCode } from "./AccountCodes";
import { AuthBack } from "./AuthBack";
import { emailAuthCopy } from "./email-auth-copy";
import { codeError, secondStepCopy } from "./second-step-copy";
import { useRequest } from "./use-request";

/** The code that an account with two-step verification wants after a sign-in. */
export function SecondStep({
  step,
  onSignedIn,
  onBack,
}: {
  step: WebSecondStep;
  onSignedIn: (session: WebSession) => void;
  onBack: () => void;
}) {
  const { lang } = useI18n();
  const c = secondStepCopy[lang];
  const mail = emailAuthCopy[lang];
  const [code, setCode] = useState("");
  const { busy, error, setError, run } = useRequest(
    (cause) =>
      // Too much time has passed, or the password has changed.
      cause instanceof WebApiError &&
      cause.status >= 400 &&
      cause.status < 500 &&
      cause.status !== 429 &&
      cause.code !== "mfa_invalid_code"
        ? c.startAgain
        : codeError(cause, lang),
    () => setCode(""),
  );
  const ready = !busy && !!code.trim();
  return (
    <div className="web-email-auth">
      <AuthBack disabled={busy} onClick={onBack}>
        {mail.back}
      </AuthBack>
      <h1 id="web-auth-heading">{c.secondStep}</h1>
      <p className="web-auth-subtitle">{c.secondStepBody}</p>
      <form
        className="web-email-form"
        noValidate
        aria-busy={busy}
        onSubmit={(event) => {
          event.preventDefault();
          if (ready) void run(async () => onSignedIn(await step.finish(code)));
        }}
      >
        <fieldset>
          <AuthenticatorCode value={code} onChange={setCode} onSwitch={() => setError("")} />
          {error && (
            <p className="web-auth-error" role="alert">
              {error}
            </p>
          )}
          <Button
            type="submit"
            variant="brand"
            className="h-11 w-full rounded-lg"
            disabled={!ready}
          >
            {busy ? mail.wait : mail.signIn}
          </Button>
        </fieldset>
      </form>
    </div>
  );
}
