import { Download } from "lucide-react";
import { QRCodeSVG } from "qrcode.react";
import { useRef, useState } from "react";
import { formatBillDate } from "../../lib/customer-dates";
import { useI18n } from "../../lib/i18n";
import { WebApiError, type WebSession } from "../../lib/web-auth";
import { currentPhonePlatform } from "../../lib/web-phone";
import {
  forgetWebTwoStepSetup,
  isUnanswered,
  newWebRecoveryCodes,
  turnOnWebTwoStep,
  type WebAuthenticator,
} from "../../lib/web-security";
import { CodeField } from "./AccountCodes";
import type { Confirmed } from "./AccountConfirm";
import { CopyButton } from "./CopyButton";
import { FormDialog } from "./FormDialog";
import { localDateValue } from "./model";
import { securityCopy, securityError } from "./security-copy";
import { useRequest } from "./use-request";
import { Notice } from "./WorkspaceUI";

type Dialog = {
  session: WebSession;
  confirmed: Confirmed;
  /** So many codes were made. The dialog stays open until they are put away. */
  onCodes: (count: number) => void;
  onClose: (done: boolean) => void;
};

export function TurnOnTwoStep({
  session,
  authenticator: { secret, link },
  confirmed,
  onCodes,
  onClose,
}: Dialog & { authenticator: WebAuthenticator }) {
  const { lang } = useI18n();
  const c = securityCopy[lang];
  const [code, setCode] = useState("");
  const [codes, setCodes] = useState<string[]>();
  // An earlier try may have turned it on without telling.
  const unsure = useRef(false);
  const { busy, error, run } = useRequest(
    (cause) =>
      cause instanceof WebApiError && cause.code === "mfa_off"
        ? c.setupOver
        : isUnanswered(cause)
          ? c.unsureEnable
          : securityError(cause, lang),
    () => setCode(""),
  );
  // A phone can't scan its own screen.
  const [phone] = useState(() => currentPhonePlatform() !== null);

  const turnOn = async () => {
    const made = await confirmed(() => turnOnWebTwoStep(session, code, lang)).catch((cause) => {
      const answer = cause instanceof WebApiError ? cause.code : "";
      // It went through before, and only the answer was lost, with the codes.
      if (answer === "mfa_on" && unsure.current)
        return confirmed(() => newWebRecoveryCodes(session));
      if (answer === "mfa_on" || answer === "mfa_off") forgetWebTwoStepSetup();
      unsure.current ||= isUnanswered(cause);
      throw cause;
    });
    forgetWebTwoStepSetup();
    setCodes(made);
    onCodes(made.length);
  };

  return (
    <FormDialog
      title={codes ? c.saveCodes : c.setUp}
      submit={codes ? c.done : c.turnOn}
      step={codes ? "codes" : "app"}
      busy={busy}
      disabled={!codes && code.length < 6}
      error={error}
      keep={codes ? c.codesHeld : true}
      noCancel={!!codes}
      onSubmit={() => (codes ? onClose(true) : void run(turnOn))}
      onClose={() => {
        forgetWebTwoStepSetup();
        onClose(!!codes);
      }}
    >
      {codes ? (
        <RecoveryCodes codes={codes} />
      ) : (
        <>
          <Notice>{c.twoStepPhone}</Notice>
          <ol className="two-step">
            <li>{c.installApp}</li>
            <li>
              {phone ? c.openApp : c.scan}
              {phone ? (
                <a className="workspace-button" href={link}>
                  {c.openAppLink}
                </a>
              ) : (
                <span className="two-step-qr">
                  <QRCodeSVG value={link} size={176} level="M" marginSize={3} title={c.scan} />
                </span>
              )}
              <small>{c.typeKey}</small>
              <span className="account-number">
                <bdi dir="ltr">{secret.replace(/(.{4})(?=.)/g, "$1 ")}</bdi>
                <CopyButton text={secret} />
              </span>
            </li>
            <li>
              <CodeField label={c.firstCode} value={code} onChange={setCode} />
            </li>
          </ol>
        </>
      )}
    </FormDialog>
  );
}

/** Asks, and then shows the codes that took the place of the old ones. */
export function NewRecoveryCodes({ session, confirmed, onCodes, onClose }: Dialog) {
  const { lang } = useI18n();
  const c = securityCopy[lang];
  const [codes, setCodes] = useState<string[]>();
  const { busy, error, run } = useRequest((cause) =>
    isUnanswered(cause) ? c.unsureCodes : securityError(cause, lang),
  );
  const make = async () => {
    const made = await confirmed(() => newWebRecoveryCodes(session));
    setCodes(made);
    onCodes(made.length);
  };
  return (
    <FormDialog
      title={codes ? c.saveCodes : c.askNewCodes}
      submit={codes ? c.done : c.makeCodes}
      step={codes ? "codes" : undefined}
      busy={busy}
      error={error}
      keep={codes && c.codesHeld}
      noCancel={!!codes}
      onSubmit={() => (codes ? onClose(true) : void run(make))}
      onClose={() => onClose(!!codes)}
    >
      {codes ? (
        <RecoveryCodes codes={codes} />
      ) : (
        <p className="workspace-dialog-description">{c.askNewCodesBody}</p>
      )}
    </FormDialog>
  );
}

export function RecoveryCodes({ codes }: { codes: string[] }) {
  const { lang } = useI18n();
  const c = securityCopy[lang];
  const text = codes.join("\n");
  function download() {
    // The date tells these from the ones that they replaced.
    const title = `${c.codesFile}, ${formatBillDate(Date.now(), lang, "gregorian")}`;
    const url = URL.createObjectURL(
      new Blob([`${title}\n${c.codesFileHelp}\n\n${text}\n`], {
        type: "text/plain;charset=utf-8",
      }),
    );
    const link = document.createElement("a");
    link.href = url;
    link.download = `kaata-recovery-codes-${localDateValue()}.txt`;
    link.click();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
  return (
    <>
      <p className="workspace-dialog-description">{c.saveCodesBody}</p>
      <ul className="recovery-codes" dir="ltr">
        {codes.map((code) => (
          <li key={code}>{code}</li>
        ))}
      </ul>
      <div className="recovery-codes-actions">
        <CopyButton text={text} />
        <button type="button" className="workspace-button small" onClick={download}>
          <Download aria-hidden="true" />
          {c.download}
        </button>
      </div>
    </>
  );
}
