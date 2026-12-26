import { decodePeopleQr, PEOPLE_PROFILE_URL_PREFIX } from "../lib/people-qr";

// On Android, Apple's page hands its answer back as kaata://apple-auth#… (lib/auth
// acquireAppleTokenWeb). expo-web-browser hears that link through a listener of its
// own. The router has no such screen and would cover the page with "Unmatched
// Route", so it is told to stay where it is.
export function redirectSystemPath({ path }: { path: string; initial: boolean }): string | null {
  if (path.startsWith("kaata://apple-auth")) return null;
  if (!path.startsWith(PEOPLE_PROFILE_URL_PREFIX)) return path;

  // The browser may append locale or campaign parameters. Only the account
  // identifier goes into the native profile route.
  const profileUrl = path.split(/[?#]/, 1)[0].replace(/\/$/, "");
  const accountId = decodePeopleQr(profileUrl);
  return accountId ? `/people/${accountId}` : "/people/unavailable";
}
