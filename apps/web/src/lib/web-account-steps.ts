// What someone was in the middle of on the Security page. A phone's browser may
// drop the page while they read a mailed code or add Kaata to their
// authenticator app, so this tab remembers it for a while, for this account
// only. Never a code or a password.
type Step = "confirm-code" | "password-code" | "authenticator";
const key = (step: Step) => `kaata_account_step_${step}`;

export function keepAccountStep(step: Step, account: string, until: number, value: object) {
  try {
    window.sessionStorage.setItem(key(step), JSON.stringify({ account, until, value }));
  } catch {
    // Without storage it lasts as long as the page.
  }
}

export function readAccountStep<T>(
  step: Step,
  account: string,
): { until: number; value: T } | null {
  try {
    const kept = JSON.parse(window.sessionStorage.getItem(key(step)) ?? "null");
    return kept?.account === account && kept.until > Date.now() ? kept : null;
  } catch {
    return null;
  }
}

export function dropAccountStep(...steps: Step[]) {
  try {
    for (const step of steps) window.sessionStorage.removeItem(key(step));
  } catch {
    // See above.
  }
}

export const dropAccountSteps = () =>
  dropAccountStep("confirm-code", "password-code", "authenticator");
