import { Check } from "lucide-react";
import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { useToast } from "../../components/Toast";
import { useDark } from "../../lib/appearance";
import { localDigits } from "../../lib/customer-dates";
import { useI18n } from "../../lib/i18n";
import {
  consumeWebAppleCallback,
  dismissWebAppleCallback,
  startWebAppleSignIn,
} from "../../lib/web-apple";
import { loadWebAuthProviders, WebApiError, type WebSession } from "../../lib/web-auth";
import { mountGoogleButton } from "../../lib/web-google";
import {
  connectWebProvider,
  disconnectWebProvider,
  getWebSecurity,
  isUnanswered,
  removeWebPassword,
  setUpWebTwoStep,
  turnOffWebTwoStep,
  type WebAuthenticator,
  type WebSecurity,
} from "../../lib/web-security";
import { WithEmail } from "./AccountCodes";
import { useConfirmation, type Confirmed } from "./AccountConfirm";
import { ChangePassword, CreatePassword } from "./AccountPassword";
import { AccountReadState, useAccountRead } from "./AccountRead";
import { AccountSessions } from "./AccountSessions";
import { NewRecoveryCodes, TurnOnTwoStep } from "./AccountTwoStep";
import { emailAuthCopy } from "./email-auth-copy";
import { FormDialog } from "./FormDialog";
import { ProviderLogo } from "./ProviderLogo";
import { securityCopy, securityError } from "./security-copy";
import { providerNames } from "./sessions-copy";
import { useRequest } from "./use-request";
import { Notice } from "./WorkspaceUI";
import "./AccountSecurity.css";

/** How the account is opened, and where it is open now. */
export default function AccountSecurity({
  session,
  online,
}: {
  session: WebSession;
  online: boolean;
}) {
  const { lang } = useI18n();
  const toast = useToast();
  const read = useAccountRead(
    useCallback((signal: AbortSignal) => getWebSecurity(session, signal), [session]),
    online,
  );
  const { value: security, load, replace } = read;
  // A change here can sign other devices out.
  const [changes, setChanges] = useState(0);
  const { confirmed, question } = useConfirmation(session);
  // The sessions come below, so they wait until the cards above have their size.
  const settled = useRef(false);
  settled.current ||= !!security || read.failed || !online;

  const card: Omit<CardProps, "security"> = {
    session,
    online,
    async confirmed(change) {
      try {
        return await confirmed(change);
      } catch (cause) {
        // The account is no longer what this page shows, or nobody can tell.
        if (isUnanswered(cause) || (cause instanceof WebApiError && cause.status === 409)) {
          void load();
          setChanges((count) => count + 1);
        }
        throw cause;
      }
    },
    reload: () => void load(),
    onChanged(change, message) {
      replace((now) => now && { ...now, ...change });
      setChanges((count) => count + 1);
      if (message) toast.push(message, "success");
    },
  };

  return (
    <div className="settings-card-stack">
      {(!security || read.failed) && (
        <div className="settings-card">
          <div className="settings-card-body">
            <AccountReadState {...read} online={online} copy={securityCopy[lang]} />
          </div>
        </div>
      )}
      {security && (
        <>
          <SignInMethods security={security} {...card} />
          <PasswordCard security={security} {...card} />
          <TwoStepCard security={security} {...card} />
        </>
      )}
      <AccountSessions
        session={session}
        online={online}
        changes={changes}
        hidden={!settled.current}
        phoneNote={security?.twoStep ? securityCopy[lang].phoneStaysOut : undefined}
      />
      {question}
    </div>
  );
}

type CardProps = {
  security: WebSecurity;
  session: WebSession;
  online: boolean;
  confirmed: Confirmed;
  /** What is different now, and what to say about it. */
  onChanged: (change: Partial<WebSecurity>, message?: string) => void;
  reload: () => void;
};
type Provider = "google" | "apple";
type Proof = { token: string; nonce: string };

export function SignInMethods({ security, session, online, confirmed, onChanged }: CardProps) {
  const { lang } = useI18n();
  const c = securityCopy[lang];
  const names = providerNames[lang];
  const [dialog, setDialog] = useState<{ connect: boolean; provider: Provider } | null>(null);
  const apple = useRequest((cause) => securityError(cause, lang, names.apple));
  const several = security.methods.length > 1;
  // Google and the password often have the same address. Its owner can then sign
  // in with that Google account again.
  const address = (provider?: string) =>
    security.methods.find((each) => each.provider === provider)?.email ?? "";
  const leaving = dialog && !dialog.connect ? address(dialog.provider) : "";
  const staysOpen =
    !!leaving &&
    security.methods.some(
      ({ provider, email = "" }) =>
        provider !== dialog?.provider && email.toLowerCase() === leaving.toLowerCase(),
    );

  async function connect(provider: Provider, { token, nonce }: Proof) {
    const next = await confirmed(() =>
      connectWebProvider(session, provider, { token, nonce }, lang),
    );
    onChanged(next, c.isConnected.replace("{provider}", names[provider]));
  }
  // Apple's page takes the place of this one, and then comes back here.
  useEffect(() => {
    const answer = consumeWebAppleCallback();
    if (!("connect" in answer) || answer.connect !== session.account_id) return;
    dismissWebAppleCallback();
    if (answer.status === "connect") void apple.run(() => connect("apple", answer));
    else if (answer.status === "error")
      apple.setError(c.notConfirmed.replace("{provider}", names.apple));
  }, []);
  const goToApple = async () => {
    const { apple: found } = await loadWebAuthProviders();
    if (!found) throw new WebApiError("Apple sign-in is off.", 503, "unavailable");
    startWebAppleSignIn(found.start_url, session.account_id);
  };

  return (
    <section className="settings-card" aria-labelledby="account-methods">
      <div className="settings-card-body">
        <h2 id="account-methods">{c.methods}</h2>
        <p>{c.methodsHelp}</p>
        <ul className="account-rows">
          {(["google", "apple"] as const).map((provider) => {
            const method = security.methods.find((each) => each.provider === provider);
            const here = security.current === provider;
            const connecting = provider === "apple" && apple.busy;
            return (
              <li className="account-row" key={provider}>
                <span className="account-row-icon" aria-hidden="true">
                  <ProviderLogo provider={provider} />
                </span>
                <div className="account-row-text">
                  <p className="account-row-name">
                    <span id={`account-${provider}`}>{names[provider]}</span>
                    {method && (
                      <span className="account-badge">
                        <Check aria-hidden="true" />
                        {c.connected}
                      </span>
                    )}
                  </p>
                  {method ? (
                    method.email && (
                      <p className="account-row-help">
                        <bdi dir="ltr" className="account-address">
                          {method.email}
                        </bdi>
                      </p>
                    )
                  ) : (
                    <p className="account-row-help" role={connecting ? "status" : undefined}>
                      {connecting ? c.connecting : c.notConnected}
                    </p>
                  )}
                  {method && here && several && <p className="account-row-help">{c.inUseHere}</p>}
                </div>
                {(!method || (several && !here)) && (
                  <button
                    type="button"
                    className="workspace-button small"
                    id={`account-${provider}-change`}
                    aria-labelledby={`account-${provider}-change account-${provider}`}
                    aria-haspopup={method || provider === "google" ? "dialog" : undefined}
                    disabled={!online || connecting}
                    onClick={() =>
                      method || provider === "google"
                        ? setDialog({ connect: !method, provider })
                        : void apple.run(goToApple, (cause) =>
                            isUnanswered(cause)
                              ? c.didNotWork
                              : securityError(cause, lang, names.apple),
                          )
                    }
                  >
                    {method ? c.disconnect : c.connect}
                  </button>
                )}
              </li>
            );
          })}
        </ul>
        {apple.error && (
          <p className="account-error" role="alert">
            {apple.error}
          </p>
        )}
      </div>
      {dialog?.connect && (
        <ConnectGoogle
          onConnect={(proof) => connect("google", proof)}
          onClose={() => setDialog(null)}
        />
      )}
      {dialog && !dialog.connect && (
        <AskFirst
          title={c.askDisconnect.replace("{provider}", names[dialog.provider])}
          body={
            staysOpen ? (
              <WithEmail
                text={c.askDisconnectSameEmail.replaceAll("{provider}", names[dialog.provider])}
                email={leaving}
              />
            ) : (
              c.askDisconnectBody.replace("{provider}", names[dialog.provider])
            )
          }
          note={security.twoStep ? c.phoneStaysOut : undefined}
          submit={c.disconnect}
          onSubmit={async () => {
            const { provider } = dialog;
            const next = await confirmed(() => disconnectWebProvider(session, provider, lang));
            onChanged(next, c.isDisconnected.replace("{provider}", names[provider]));
          }}
          onClose={() => setDialog(null)}
        />
      )}
    </section>
  );
}

function ConnectGoogle({
  onConnect,
  onClose,
}: {
  onConnect: (proof: Proof) => Promise<void>;
  onClose: () => void;
}) {
  const { lang } = useI18n();
  const c = securityCopy[lang];
  const dark = useDark();
  const holder = useRef<HTMLDivElement>(null);
  const [state, setState] = useState<"loading" | "ready" | "failed">("loading");
  // Google's button answers once, so every new try gets a new one.
  const [attempt, setAttempt] = useState(0);
  const { busy, error, run } = useRequest((cause) =>
    securityError(cause, lang, providerNames[lang].google),
  );
  async function chosen(proof: Proof) {
    if (await run(() => onConnect(proof))) onClose();
    else setAttempt((count) => count + 1);
  }
  const latest = useRef(chosen);
  latest.current = chosen;

  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    async function show() {
      const { google } = await loadWebAuthProviders(signal);
      if (!google || !holder.current) throw new Error("Google sign-in is off");
      const answer = (token: string, nonce: string) => void latest.current({ token, nonce });
      await mountGoogleButton(holder.current, lang, google.client_id, answer, signal, dark);
    }
    setState("loading");
    show()
      .then(() => "ready" as const)
      .catch(() => "failed" as const)
      .then((next) => {
        if (!signal.aborted) setState(next);
      });
    return () => controller.abort();
  }, [lang, dark, attempt]);

  return (
    <FormDialog title={c.connectGoogle} busy={busy} error={error} onClose={onClose}>
      <p className="workspace-dialog-description">{c.connectGoogleBody}</p>
      <div
        ref={holder}
        className={`connect-google ${busy ? "is-busy" : ""}`}
        hidden={state === "failed"}
        inert={busy}
      />
      {state === "failed" ? (
        <div className="account-retry">
          <p role="alert">{c.googleFailed}</p>
          <button
            type="button"
            className="workspace-button small"
            onClick={() => setAttempt((count) => count + 1)}
          >
            {c.retry}
          </button>
        </div>
      ) : (
        <p className="sr-only" role="status">
          {busy ? c.connecting : state === "loading" ? c.googleLoading : ""}
        </p>
      )}
    </FormDialog>
  );
}

export function PasswordCard({
  security,
  session,
  online,
  confirmed,
  onChanged,
  reload,
}: CardProps) {
  const { lang } = useI18n();
  const c = securityCopy[lang];
  const [dialog, setDialog] = useState<"create" | "change" | "remove" | null>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const close = () => setDialog(null);
  const password = security.methods.find((each) => each.provider === "email");
  const email = password?.email ?? "";
  const several = security.methods.length > 1;
  const here = security.current === "email";
  const note = security.twoStep ? c.phoneStaysOut : undefined;
  return (
    <section className="settings-card" aria-labelledby="account-password">
      <div className="settings-card-body">
        <h2 id="account-password" ref={heading} tabIndex={-1}>
          {c.password}
        </h2>
        <p>
          {password ? (
            <WithEmail
              text={security.username ? c.passwordHelpUsername : c.passwordHelp}
              email={email}
            />
          ) : (
            c.noPassword
          )}
        </p>
        {password && several && here && <p>{c.removeHow}</p>}
      </div>
      <footer className="settings-card-footer">
        {password && several && !here && (
          <button
            type="button"
            className="workspace-button"
            aria-haspopup="dialog"
            disabled={!online}
            onClick={() => setDialog("remove")}
          >
            {c.removePassword}
          </button>
        )}
        <button
          type="button"
          className="workspace-button"
          aria-haspopup="dialog"
          disabled={!online}
          onClick={() => setDialog(password ? "change" : "create")}
        >
          {password ? c.changePassword : c.setPassword}
        </button>
      </footer>
      {dialog === "create" && (
        <CreatePassword
          session={session}
          setupEmail={security.setupEmail}
          confirmed={confirmed}
          onSaved={(address) => {
            close();
            const methods = [
              ...security.methods.filter((each) => each !== password),
              { provider: "email" as const, email: address },
            ];
            onChanged({ methods }, c.passwordSaved);
          }}
          onClose={close}
        />
      )}
      {dialog === "change" && (
        <ChangePassword
          session={session}
          email={email}
          note={note}
          confirmed={confirmed}
          onSaved={() => {
            close();
            onChanged({}, c.passwordChanged);
          }}
          onClose={close}
        />
      )}
      {dialog === "remove" && (
        <AskFirst
          title={c.askRemovePassword}
          body={c.askRemovePasswordBody}
          note={note}
          submit={c.removePassword}
          onSubmit={async () => {
            await confirmed(() => removeWebPassword(session, lang));
            const methods = security.methods.filter((each) => each !== password);
            onChanged({ methods }, c.passwordRemoved);
            // Where the code for a new one goes is not known yet.
            reload();
          }}
          onClose={(done) => {
            close();
            // The button that asked has gone.
            if (done) requestAnimationFrame(() => heading.current?.focus({ preventScroll: true }));
          }}
        />
      )}
    </section>
  );
}

export function TwoStepCard({ security, session, online, confirmed, onChanged }: CardProps) {
  const { lang } = useI18n();
  const toast = useToast();
  const c = securityCopy[lang];
  const [dialog, setDialog] = useState<WebAuthenticator | "codes" | "off" | null>(null);
  const close = () => setDialog(null);
  const setup = useRequest((cause) => securityError(cause, lang));
  const { twoStep: on, recoveryCodesLeft: left } = security;
  const codesMade = (count: number) => onChanged({ twoStep: true, recoveryCodesLeft: count });
  return (
    <section className="settings-card" aria-labelledby="account-two-step">
      <div className="settings-card-body">
        <h2 id="account-two-step" className="account-heading">
          {c.twoStep}
          {on && (
            <span className="account-badge">
              <Check aria-hidden="true" />
              {c.on}
            </span>
          )}
        </h2>
        <p>{on ? c.twoStepOn : c.twoStepOff}</p>
        {on && (
          <p>
            {left > 1
              ? c.codesLeft.replace("{n}", localDigits(left, lang))
              : left
                ? c.oneCodeLeft
                : c.noCodesLeft}
          </p>
        )}
        {on && (
          <div className="account-tips account-row-help">
            <p>{c.newPhone}</p>
            <p>{c.twoStepOnPhone}</p>
          </div>
        )}
        {setup.error && (
          <p className="account-error" role="alert">
            {setup.error}
          </p>
        )}
      </div>
      <footer className="settings-card-footer">
        {on && (
          <button
            type="button"
            className="workspace-button"
            aria-haspopup="dialog"
            disabled={!online}
            onClick={() => setDialog("codes")}
          >
            {c.newCodes}
          </button>
        )}
        <button
          type="button"
          className="workspace-button"
          aria-haspopup="dialog"
          disabled={!online}
          aria-busy={setup.busy}
          onClick={() => {
            // It stays enabled, so that the focus comes back to it at the end.
            if (on) setDialog("off");
            else
              void setup.run(
                async () => setDialog(await confirmed(() => setUpWebTwoStep(session))),
                // Nothing is different yet when no answer came.
                (cause) => (isUnanswered(cause) ? c.didNotWork : securityError(cause, lang)),
              );
          }}
        >
          {setup.busy && <span className="workspace-spinner" aria-hidden="true" />}
          {on ? c.turnOff : c.turnOn}
        </button>
        <span className="sr-only" role="status">
          {setup.busy ? emailAuthCopy[lang].wait : ""}
        </span>
      </footer>
      {dialog && typeof dialog === "object" && (
        <TurnOnTwoStep
          session={session}
          authenticator={dialog}
          confirmed={confirmed}
          onCodes={codesMade}
          onClose={(done) => {
            close();
            if (done) toast.push(c.turnedOn, "success");
          }}
        />
      )}
      {dialog === "codes" && (
        <NewRecoveryCodes
          session={session}
          confirmed={confirmed}
          onCodes={codesMade}
          onClose={close}
        />
      )}
      {dialog === "off" && (
        <AskFirst
          title={c.askTurnOff}
          body={c.askTurnOffBody}
          submit={c.turnOff}
          onSubmit={async () => {
            const next = await confirmed(() => turnOffWebTwoStep(session, lang));
            onChanged(next, c.turnedOff);
          }}
          onClose={close}
        />
      )}
    </section>
  );
}

/** One question before a way in goes. */
function AskFirst({
  title,
  body,
  note,
  submit,
  onSubmit,
  onClose,
}: {
  title: string;
  body: ReactNode;
  note?: string;
  submit: string;
  onSubmit: () => Promise<void>;
  onClose: (done: boolean) => void;
}) {
  const { lang } = useI18n();
  const { busy, error, run } = useRequest((cause) => securityError(cause, lang));
  return (
    <FormDialog
      title={title}
      submit={submit}
      danger
      busy={busy}
      error={error}
      onSubmit={() => void run(onSubmit).then((done) => done && onClose(true))}
      onClose={() => onClose(false)}
    >
      <p className="workspace-dialog-description">{body}</p>
      {note && <Notice>{note}</Notice>}
    </FormDialog>
  );
}
