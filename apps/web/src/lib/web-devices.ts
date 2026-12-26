import { WebApiError, webSessionRequest, type WebSession } from "./web-auth";

const platforms = ["android", "ios", "web", "unknown"] as const;
const providers = ["google", "apple", "email", "unknown"] as const;

/** One place the account is signed in. */
export type WebDevice = {
  /** Names this row towards the server. The browser in use has none. */
  id?: string;
  platform: (typeof platforms)[number];
  provider: (typeof providers)[number];
  current: boolean;
  lastSeen: number;
  lastSignIn: number;
  appVersion?: string;
  browser?: string;
  system?: string;
  model?: string;
  /** How many sign-ins the row stands for. */
  sessions: number;
};

function text(value: unknown): value is string | undefined {
  return value === undefined || (typeof value === "string" && value.length <= 80);
}

function time(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value > 0;
}

export function parseWebDevices(value: unknown): WebDevice[] {
  const invalid = () =>
    new WebApiError("The list of devices could not be read.", 502, "invalid_response");
  const list = (value as { devices?: unknown } | null)?.devices;
  if (!Array.isArray(list)) throw invalid();
  const devices = list.map((raw: Record<string, unknown>): WebDevice => {
    const platform = platforms.find((name) => name === raw?.platform);
    const provider = providers.find((name) => name === raw?.provider);
    const current = raw?.current === true;
    if (
      !platform ||
      !provider ||
      !time(raw.last_seen_at_ms) ||
      !time(raw.last_sign_in_at_ms) ||
      ![raw.id, raw.app_version, raw.browser, raw.system, raw.model].every(text) ||
      !(raw.sessions === undefined || time(raw.sessions)) ||
      // Every other row can be signed out.
      (!current && !raw.id)
    )
      throw invalid();
    return {
      id: current ? undefined : (raw.id as string),
      platform,
      provider,
      current,
      lastSeen: raw.last_seen_at_ms,
      lastSignIn: raw.last_sign_in_at_ms,
      appVersion: raw.app_version as string | undefined,
      browser: raw.browser as string | undefined,
      system: raw.system as string | undefined,
      model: raw.model as string | undefined,
      sessions: raw.sessions ?? 1,
    };
  });
  if (devices.filter((device) => device.current).length !== 1) throw invalid();
  return devices;
}

async function request(session: WebSession, path: string, init: RequestInit) {
  return parseWebDevices(await webSessionRequest(session, path, init));
}

export function getWebDevices(session: WebSession, signal?: AbortSignal): Promise<WebDevice[]> {
  return request(session, "/v1/account/devices", { signal });
}

/** Signs out one row, or everything but this browser. Answers with what is left. */
export function signOutWebDevices(
  session: WebSession,
  target: { id: string } | { others: true },
  signal?: AbortSignal,
): Promise<WebDevice[]> {
  return request(session, "/v1/account/devices/sign-out", {
    method: "POST",
    body: JSON.stringify(target),
    signal,
  });
}
