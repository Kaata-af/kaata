import { rememberedSource } from "./analytics";
import { WEB_SESSION_EVENT, getWebSession, webRequest } from "./web-auth";

/** Tells the server which link a new customer came through, right after they open
 * an account in this browser. It only takes the first answer for an account, and
 * only on the account's first day, so signing in again changes nothing. */
export function watchSignUps(): () => void {
  let known = getWebSession()?.account_id;
  const changed = () => {
    const account = getWebSession()?.account_id;
    if (!account || account === known) {
      known = account;
      return;
    }
    known = account;
    const source = rememberedSource();
    if (!source) return;
    webRequest("/v1/account/source", { method: "POST", body: JSON.stringify({ source }) }).catch(
      () => {
        // Best effort. Signing in must not notice.
      },
    );
  };
  window.addEventListener(WEB_SESSION_EVENT, changed);
  return () => window.removeEventListener(WEB_SESSION_EVENT, changed);
}
