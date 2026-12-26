import { useState } from "react";
import { dropAccountStep, keepAccountStep, readAccountStep } from "../../lib/web-account-steps";
import { WebApiError } from "../../lib/web-auth";
import { isUnanswered } from "../../lib/web-security";

/** `next` is when another code can be mailed. It is missing while nobody knows
 * whether one was sent. */
type Mailed = { email: string; next?: number };
const LASTS = 15 * 60_000;

/** The code that was mailed for one purpose. Its owner may leave the page to
 * read it, so the page still knows about it when they come back. */
export function useMailedCode(account: string, purpose: "confirm-code" | "password-code") {
  const [sent, setSent] = useState(() => {
    const kept = readAccountStep<Mailed>(purpose, account)?.value;
    return { email: kept?.email ?? "", next: kept?.next ?? 0, again: false };
  });
  const keep = (value: Mailed, until = Date.now() + LASTS) =>
    keepAccountStep(purpose, account, until, value);

  /** Mails a code to `email`. `start` answers when the next one can be sent. */
  async function send(email: string, start: () => Promise<number>) {
    const before = readAccountStep<Mailed>(purpose, account);
    const same = before?.value.email === email;
    keep({ email, next: same ? before?.value.next : undefined });
    let next: number;
    try {
      next = await start();
    } catch (cause) {
      const tooSoon = cause instanceof WebApiError && cause.details?.limit === "minute";
      if (!same || !tooSoon) {
        if (!isUnanswered(cause)) {
          if (before) keep(before.value, before.until);
          else dropAccountStep(purpose);
        }
        throw cause;
      }
      // It was sent before, and only the answer was lost.
      next = Date.now() + (cause.retryAfterSeconds ?? 60) * 1000;
    }
    keep({ email, next });
    setSent((now) => ({ email, next, again: now.next > 0 }));
  }
  function forget() {
    dropAccountStep(purpose);
    setSent({ email: "", next: 0, again: false });
  }
  return { ...sent, send, forget };
}
