import { CircleHelp, Globe, Monitor, Smartphone, Tablet, type LucideIcon } from "lucide-react";
import { useCallback, useId, useRef, useState } from "react";
import { useToast } from "../../components/Toast";
import { formatBillDate, localDigits } from "../../lib/customer-dates";
import { useI18n, type Lang } from "../../lib/i18n";
import { WebApiError, type WebSession } from "../../lib/web-auth";
import { getWebDevices, signOutWebDevices, type WebDevice } from "../../lib/web-devices";
import { AccountReadState, useAccountRead } from "./AccountRead";
import { ConfirmDelete } from "./ConfirmDelete";
import { eventTime } from "./model";
import { deviceName, providerNames, sessionsCopy } from "./sessions-copy";
import "./AccountSettings.css";

function deviceIcon({ platform, system, model }: WebDevice): LucideIcon {
  if (platform === "unknown") return CircleHelp;
  if (system === "ipad" || model === "iPad") return Tablet;
  if (platform !== "web" || system === "iphone" || system === "android") return Smartphone;
  return system ? Monitor : Globe;
}

/** Asking for the second code when signing in came with 3.2. */
function asksNoCode({ platform, appVersion = "" }: WebDevice): boolean {
  if (platform !== "android" && platform !== "ios") return false;
  const [major, minor] = appVersion.split(".").map(Number);
  return !(major > 3 || (major === 3 && minor >= 2));
}

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

/** “5 minutes ago”, and the date once a week has passed. */
export function timeAgo(ms: number, now: number, lang: Lang): string {
  const c = sessionsCopy[lang];
  const age = Math.max(0, now - ms);
  if (age < MINUTE) return c.now;
  if (age >= 7 * DAY) return c.on.replace("{date}", formatBillDate(ms, lang, "gregorian"));
  const [unit, [one, many]] =
    age < HOUR ? [MINUTE, c.minutes] : age < DAY ? [HOUR, c.hours] : [DAY, c.days];
  const n = Math.floor(age / unit);
  return n === 1 ? one : many.replace("{n}", localDigits(n, lang));
}

export function AccountSessions({
  session,
  online,
  changes = 0,
  hidden,
  phoneNote,
}: {
  session: WebSession;
  online: boolean;
  /** Counts the changes on the same page that can sign a device out. */
  changes?: number;
  hidden?: boolean;
  /** What to know before an older phone app is signed out. */
  phoneNote?: string;
}) {
  const { lang } = useI18n();
  const c = sessionsCopy[lang];
  const toast = useToast();
  const heading = useRef<HTMLHeadingElement>(null);
  const [asking, setAsking] = useState<WebDevice | "others" | null>(null);
  const read = useAccountRead(
    useCallback((signal: AbortSignal) => getWebDevices(session, signal), [session, changes]),
    online,
  );
  const { value: devices } = read;

  async function signOut(target: WebDevice | "others") {
    try {
      read.replace(
        await signOutWebDevices(
          session,
          target === "others" ? { others: true } : { id: target.id! },
        ),
      );
    } catch (cause) {
      // The row became this very session, for example after a renewal.
      if (cause instanceof WebApiError && cause.code === "current_session") return void read.load();
      throw cause;
    }
    toast.push(
      target === "others"
        ? c.othersSignedOut
        : c.signedOut.replace("{name}", () => deviceName(target, lang)),
      "success",
    );
  }

  return (
    <section className="settings-card" aria-labelledby="account-sessions" hidden={hidden}>
      <div className="settings-card-body">
        <h2 id="account-sessions" ref={heading} tabIndex={-1}>
          {c.title}
        </h2>
        <p>{c.help}</p>
        {devices && <DeviceList devices={devices} online={online} onSignOut={setAsking} />}
        <AccountReadState {...read} online={online} copy={c} />
      </div>
      {devices && devices.length > 1 && (
        <footer className="settings-card-footer">
          <button
            type="button"
            className="workspace-button"
            aria-haspopup="dialog"
            disabled={!online}
            onClick={() => setAsking("others")}
          >
            {c.others}
          </button>
        </footer>
      )}
      {asking && (
        <ConfirmDelete
          title={
            asking === "others"
              ? c.askOthers
              : c.ask.replace("{name}", () => deviceName(asking, lang))
          }
          body={
            asking === "others"
              ? c.askOthersBody
              : asking.platform === "web"
                ? c.askBrowser
                : c.askPhone
          }
          note={
            (asking === "others" ? (devices ?? []) : [asking]).some(asksNoCode) ? phoneNote : null
          }
          confirm={asking === "others" ? c.others : c.signOut}
          onConfirm={() => signOut(asking)}
          onClose={(done) => {
            setAsking(null);
            // The button that asked has gone with its row.
            if (done) requestAnimationFrame(() => heading.current?.focus({ preventScroll: true }));
          }}
        />
      )}
    </section>
  );
}

export function DeviceList({
  devices,
  online,
  now = Date.now(),
  onSignOut,
}: {
  devices: WebDevice[];
  online: boolean;
  now?: number;
  onSignOut: (device: WebDevice) => void;
}) {
  const { lang } = useI18n();
  const c = sessionsCopy[lang];
  const id = useId();
  return (
    <ul className="account-rows">
      {devices.map((device, index) => {
        const Icon = deviceIcon(device);
        const name = deviceName(device, lang);
        // Sign-ins from before browsers were told apart share one row.
        const unnamed =
          device.platform === "web" && device.sessions > 1 && !device.browser && !device.system;
        return (
          <li className="account-row" key={device.id ?? "current"}>
            <span className="account-row-icon" aria-hidden="true">
              <Icon />
            </span>
            <div className="account-row-text">
              <p className="account-row-name">
                <bdi id={`${id}-${index}`}>{name}</bdi>
                {device.current && <span className="account-badge">{c.current}</span>}
              </p>
              <p className="account-row-details">
                {device.appVersion && (
                  <span>
                    {c.app} <bdi dir="ltr">{device.appVersion}</bdi>
                  </span>
                )}
                {device.provider !== "unknown" && (
                  <span>{providerNames[lang][device.provider]}</span>
                )}
                {device.current ? (
                  <span>{c.activeNow}</span>
                ) : (
                  <time
                    dateTime={new Date(device.lastSeen).toISOString()}
                    title={eventTime(device.lastSeen, lang)}
                  >
                    {c.lastActive.replace("{time}", timeAgo(device.lastSeen, now, lang))}
                  </time>
                )}
              </p>
              {unnamed && <p className="account-row-help">{c.browsersHelp}</p>}
            </div>
            {!device.current && (
              <button
                type="button"
                className="workspace-button small"
                id={`${id}-${index}-out`}
                aria-labelledby={`${id}-${index}-out ${id}-${index}`}
                aria-haspopup="dialog"
                disabled={!online}
                onClick={() => onSignOut(device)}
              >
                {c.signOut}
              </button>
            )}
          </li>
        );
      })}
    </ul>
  );
}
