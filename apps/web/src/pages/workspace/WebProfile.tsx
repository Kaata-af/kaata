import {
  createContext,
  useContext,
  useEffect,
  useLayoutEffect,
  useId,
  useRef,
  useState,
  useSyncExternalStore,
  type FormEvent,
  type ReactNode,
} from "react";
import { BrandLogo } from "../../components/BrandLogo";
import { ContactHelp } from "../../components/WhatsApp";
import { AppOpening } from "../../components/AppOpening";
import { Button } from "../../components/ui/button";
import { Input } from "../../components/ui/input";
import { SelectField } from "../../components/ui/select-field";
import { useToast } from "../../components/Toast";
import { useI18n, type Lang } from "../../lib/i18n";
import { isSameWebSession, WebApiError, type WebSession } from "../../lib/web-auth";
import { leaveWeb, UnsentWorkError, WebStoreUpgradeBlocked } from "../../lib/web-store";
import { createWebActivity } from "../../lib/web-activity";
import type { WebProfile } from "../../lib/web-profile";
import { createWebProfileFlow, type WebProfileFlow } from "../../lib/web-profile-flow";
import { workspaceCopy } from "./copy";
import { unsentWarning } from "./unsent-copy";
import { webProfileCopy } from "./web-profile-copy";
import { WebDiscoverySetting } from "./WebDiscoverySetting";
import "./WebProfile.css";

const ProfileContext = createContext<WebProfileFlow | null>(null);
export const languageOptions = [
  { value: "en", label: <span lang="en">English</span> },
  { value: "fa", label: <span lang="fa">دری</span> },
  { value: "ps", label: <span lang="ps">پښتو</span> },
];

export function useProfileFlow() {
  const flow = useContext(ProfileContext);
  if (!flow) throw new Error("useProfileFlow requires WebProfileGate");
  const state = useSyncExternalStore(flow.subscribe, flow.getState, flow.getState);
  return { flow, ...state };
}

export function WebProfileGate({
  session,
  children,
}: {
  session: WebSession;
  children: ReactNode;
}) {
  const { lang } = useI18n();
  const activityLocale = useRef(lang);
  activityLocale.current = lang;
  useEffect(() => {
    const activity = createWebActivity({ session, locale: () => activityLocale.current });
    return () => activity.stop();
  }, [session]);
  // Profile edits and rolling JWT renewal preserve admission. An actual
  // credential/account change creates a fresh request owner, even if a browser
  // install ID happens to be reused.
  const owner = useRef<{ session: WebSession; flow: WebProfileFlow } | null>(null);
  if (!owner.current || !isSameWebSession(owner.current.session, session)) {
    owner.current = { session, flow: createWebProfileFlow(session) };
  }
  const flow = owner.current.flow;
  useEffect(() => {
    flow.start();
    const recover = () => flow.recover();
    window.addEventListener("online", recover);
    return () => {
      window.removeEventListener("online", recover);
      flow.stop();
    };
  }, [flow]);
  return (
    <ProfileContext.Provider value={flow}>
      <ProfileAdmission>{children}</ProfileAdmission>
    </ProfileContext.Provider>
  );
}

function ProfileAdmission({ children }: { children: ReactNode }) {
  const { admitted, profile, loading, failed, flow } = useProfileFlow();
  const { lang, setLang, t } = useI18n();
  const c = webProfileCopy[lang];
  const toast = useToast();
  const [online, setOnline] = useState(() => navigator.onLine);
  const [signingOut, setSigningOut] = useState(false);
  const [lost, setLost] = useState<number>();
  const [saving, setSaving] = useState(false);
  useEffect(() => {
    const changed = () => setOnline(navigator.onLine);
    window.addEventListener("online", changed);
    window.addEventListener("offline", changed);
    return () => {
      window.removeEventListener("online", changed);
      window.removeEventListener("offline", changed);
    };
  }, []);
  if (admitted) return children;
  if (!profile && loading) return <AppOpening />;
  async function save(values: { name: string; phone: string }) {
    setSaving(true);
    try {
      const next = await flow.save(values);
      if (next) toast.push(next.has_onboarded ? c.saved : c.kaataNext, "success");
      return !!next;
    } finally {
      setSaving(false);
    }
  }
  // Work from an earlier visit can still wait here, although no kaata is open.
  async function leave(agreed = 0) {
    setSigningOut(true);
    try {
      await leaveWeb(agreed);
    } catch (cause) {
      if (cause instanceof UnsentWorkError) setLost(cause.count);
      else
        toast.push(
          cause instanceof WebStoreUpgradeBlocked
            ? workspaceCopy[lang].closeOtherTab
            : c.signOutError,
          "error",
        );
    } finally {
      setSigningOut(false);
    }
  }
  return (
    <div className="web-profile-setup" dir={lang === "en" ? "ltr" : "rtl"}>
      <header className="web-profile-setup-header">
        <div className="web-profile-setup-brand">
          <BrandLogo className="h-9 w-9" />
          <span>{t("brand.wordmark")}</span>
        </div>
        <div className="web-profile-setup-tools">
          <SelectField
            aria-label={c.language}
            dir={lang === "en" ? "ltr" : "rtl"}
            value={lang}
            onValueChange={(value) => setLang(value as Lang)}
            options={languageOptions}
          />
          <Button
            type="button"
            variant="ghost"
            disabled={saving || signingOut}
            onClick={() => void leave()}
          >
            {c.signOut}
          </Button>
        </div>
      </header>
      <main className="web-profile-setup-main">
        {lost !== undefined && (
          <div className="web-profile-leave" role="alert">
            <p>{unsentWarning(lost, lang)}</p>
            <div>
              <Button type="button" variant="outline" onClick={() => setLost(undefined)}>
                {c.stay}
              </Button>
              <Button
                type="button"
                variant="destructive"
                disabled={signingOut}
                onClick={() => void leave(lost)}
              >
                {c.signOutAnyway}
              </Button>
            </div>
          </div>
        )}
        <div className="web-profile-setup-card">
          {profile ? (
            <ProfileForm profile={profile} online={online} onSave={save} />
          ) : (
            <ProfileLoad loading={loading} failed={failed} online={online} onRetry={flow.load} />
          )}
        </div>
        {profile && <p className="web-profile-setup-note">{c.existingDetails}</p>}
        <ContactHelp text={c.helpText}>{c.help}</ContactHelp>
      </main>
    </div>
  );
}

export function ProfileLoad({
  loading,
  failed,
  online,
  onRetry,
}: {
  loading: boolean;
  failed: boolean;
  online: boolean;
  onRetry: () => Promise<void>;
}) {
  const { lang } = useI18n();
  const c = webProfileCopy[lang];
  return (
    <div className="web-profile-load" role={failed || !online ? "alert" : "status"}>
      <p>{!online ? c.offline : failed ? c.loadError : c.loading}</p>
      {failed && (
        <Button
          type="button"
          variant="outline"
          disabled={!online || loading}
          onClick={() => void onRetry()}
        >
          {c.retry}
        </Button>
      )}
    </div>
  );
}

export function ProfileForm({
  profile,
  online,
  onSave,
  inline = false,
}: {
  profile: WebProfile;
  online: boolean;
  onSave: (values: { name: string; phone: string }) => Promise<boolean>;
  inline?: boolean;
}) {
  const { lang } = useI18n();
  const c = webProfileCopy[lang];
  const id = useId();
  const [editedName, setName] = useState<string>();
  const [editedPhone, setPhone] = useState<string>();
  const name = editedName ?? profile.name;
  const phone = editedPhone ?? profile.phone;
  const [busy, setBusy] = useState(false);
  const [discoveryBusy, setDiscoveryBusy] = useState(false);
  const { flow, loading, failed } = useProfileFlow();
  const setup = !inline;
  const refreshPending = !setup && (loading || failed);
  const saving = useRef(false);
  const form = useRef<HTMLFormElement>(null);
  const [error, setError] = useState("");
  const [invalid, setInvalid] = useState<"name" | "phone" | null>(null);
  const dirty = name.trim() !== profile.name || phone.trim() !== profile.phone;
  useLayoutEffect(() => {
    if (!error || busy) return;
    const field = form.current?.querySelector<HTMLInputElement>('input[aria-invalid="true"]');
    field?.focus({ preventScroll: true });
    (field ?? document.getElementById(`${id}-error`))?.scrollIntoView({ block: "nearest" });
  }, [error, busy, id]);
  function reset() {
    setName(undefined);
    setPhone(undefined);
    setError("");
    setInvalid(null);
  }
  async function submit(event: FormEvent) {
    event.preventDefault();
    if (saving.current || discoveryBusy || !online || refreshPending || (inline && !dirty)) return;
    setError("");
    setInvalid(null);
    if (Array.from(name.trim()).length < 2 || Array.from(name.trim()).length > 60) {
      setInvalid("name");
      setError(c.invalidName);
      return;
    }
    if (!phone.trim()) {
      setInvalid("phone");
      setError(c.invalidPhone);
      return;
    }
    setBusy(true);
    saving.current = true;
    try {
      const saved = await onSave({ name, phone });
      if (saved && inline) reset();
    } catch (cause) {
      const code = cause instanceof WebApiError ? cause.code : "";
      setInvalid(code === "invalid_name" ? "name" : code === "invalid_phone" ? "phone" : null);
      setError(
        code === "invalid_name"
          ? c.invalidName
          : code === "invalid_phone"
            ? c.invalidPhone
            : c.saveError,
      );
    } finally {
      saving.current = false;
      setBusy(false);
    }
  }
  const validation = error && (
    <p className="web-profile-error" id={`${id}-error`} role="alert">
      {error}
    </p>
  );
  const body = (
    <>
      {inline && <h2>{c.details}</h2>}
      {setup && (
        <>
          <div className="web-profile-heading">
            <h1>{c.setup}</h1>
          </div>
          <p className="web-profile-intro">{c.setupBody}</p>
        </>
      )}
      {refreshPending && loading && (
        <span className="sr-only" role="status">
          {c.loading}
        </span>
      )}
      {refreshPending && failed && (
        <ProfileLoad loading={loading} failed={failed} online={online} onRetry={flow.load} />
      )}
      <div className="web-profile-fields">
        <div>
          <label htmlFor={`${id}-name`}>{c.name}</label>
          <Input
            id={`${id}-name`}
            autoComplete="name"
            dir="auto"
            value={name}
            disabled={busy || refreshPending}
            required
            maxLength={120}
            aria-invalid={invalid === "name"}
            aria-describedby={invalid === "name" ? `${id}-error` : undefined}
            onChange={(event) => {
              setName(event.target.value);
              setError("");
              setInvalid(null);
            }}
          />
          {invalid === "name" && validation}
        </div>
        <div>
          <label htmlFor={`${id}-phone`}>{c.phone}</label>
          <Input
            id={`${id}-phone`}
            type="tel"
            autoComplete="tel"
            inputMode="tel"
            dir="ltr"
            value={phone}
            disabled={busy || refreshPending}
            required
            maxLength={80}
            aria-invalid={invalid === "phone"}
            aria-describedby={`${id}-phone-hint${invalid === "phone" ? ` ${id}-error` : ""}`}
            onChange={(event) => {
              setPhone(event.target.value);
              setError("");
              setInvalid(null);
            }}
          />
          {invalid === "phone" && validation}
          <p className="web-profile-hint" id={`${id}-phone-hint`}>
            {c.phoneHint}
          </p>
        </div>
      </div>
      {!inline && (
        <WebDiscoverySetting
          session={flow.session}
          online={online}
          disabled={busy || refreshPending}
          onBusyChange={setDiscoveryBusy}
        />
      )}
      {!invalid && validation}
      {!online && !refreshPending && (
        <p className="web-profile-hint" role="status">
          {c.offline}
        </p>
      )}
    </>
  );
  return (
    <form
      ref={form}
      className={inline ? "settings-card web-profile-form" : "web-profile-form"}
      onSubmit={submit}
      aria-busy={busy}
      aria-label={setup ? c.setup : c.title}
    >
      {inline ? <div className="settings-card-body">{body}</div> : body}
      {inline ? (
        <div className="settings-card-footer web-profile-actions">
          <button
            type="button"
            className="workspace-button"
            disabled={busy || !dirty}
            onClick={reset}
          >
            {c.discard}
          </button>
          <button
            type="submit"
            className="workspace-button primary"
            disabled={busy || refreshPending || !online || !dirty}
          >
            {busy ? c.saving : c.save}
          </button>
        </div>
      ) : (
        <div className="web-profile-actions">
          <Button type="submit" variant="brand" disabled={busy || discoveryBusy || !online}>
            {busy ? c.saving : c.continue}
          </Button>
        </div>
      )}
    </form>
  );
}
