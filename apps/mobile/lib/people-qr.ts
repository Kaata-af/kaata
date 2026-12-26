export const PEOPLE_PROFILE_URL_PREFIX = "https://kaata.af/u/";
const LEGACY_PREFIX = "kaata-person:1:";
const UUID = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/;
const NIL_UUID = "00000000-0000-0000-0000-000000000000";

function isAccountID(value: string): boolean {
  return typeof value === "string" && value.length === 36 && value !== NIL_UUID && UUID.test(value);
}

/** A profile address. The recipient still needs the usual profile permissions. */
export function encodePeopleQr(accountId: string): string | null {
  return isAccountID(accountId) ? PEOPLE_PROFILE_URL_PREFIX + accountId : null;
}

/** Scanners also accept the payload on previously printed or saved codes. */
export function decodePeopleQr(data: string): string | null {
  if (typeof data !== "string") return null;
  const accountId = data.startsWith(PEOPLE_PROFILE_URL_PREFIX)
    ? data.slice(PEOPLE_PROFILE_URL_PREFIX.length).toLowerCase()
    : data.startsWith(LEGACY_PREFIX)
      ? data.slice(LEGACY_PREFIX.length)
      : "";
  return isAccountID(accountId) ? accountId : null;
}
