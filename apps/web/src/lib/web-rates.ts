import { exchangeRates, type RateSettings } from "../../../mobile/lib/exchange-rates";
import { getWebSession, isSameWebSession, webRequest, WebApiError } from "./web-auth";

export * from "../../../mobile/lib/exchange-rates";

async function request(vaultID: string, init: RequestInit) {
  const session = getWebSession();
  if (!session) throw new WebApiError("Sign in again.", 401, "session_expired");
  const answer = exchangeRates(
    await webRequest<unknown>(`/v1/vaults/${encodeURIComponent(vaultID)}/exchange-rates`, init),
  );
  if (!isSameWebSession(getWebSession(), session))
    throw new WebApiError("The account changed.", 401, "session_changed");
  return answer;
}

export const readWebExchangeRates = (vaultID: string, signal: AbortSignal) =>
  request(vaultID, { signal });

// Settings made from older ones than the saved are refused, instead of undoing
// what somebody else just chose.
export async function saveWebExchangeRates(
  vaultID: string,
  settings: RateSettings,
  signal: AbortSignal,
) {
  const { revision, source, currency, total } = settings;
  const own = Object.fromEntries(
    Object.entries(settings.own).map(([pair, { buy, sell, at }]) => [pair, { buy, sell, at }]),
  );
  const saved = await request(vaultID, {
    method: "PUT",
    signal,
    body: JSON.stringify({ revision, source, currency, total, own }),
  });
  if (saved.settings.revision <= revision)
    throw new WebApiError("Unconfirmed exchange rates.", 502, "invalid_response");
  return saved;
}
