import { randomUUID } from "expo-crypto";
import { getSessionAccountIdSync } from "./db-tx";

let pending: { id: string; account: string | null; until: number } | undefined;

export function goldCheckoutRoute() {
  const id = randomUUID();
  pending = { id, account: getSessionAccountIdSync(), until: Date.now() + 60_000 };
  return { pathname: "/pro" as const, params: { checkout: id } };
}

// Only an in-app press can add an intent. A deep link to /pro remains a
// membership screen, even if the link has a checkout parameter.
export function takeGoldCheckoutIntent(id: unknown, account: string) {
  if (!pending || pending.id !== id) return false;
  const intent = pending;
  pending = undefined;
  return intent.account === account && intent.until > Date.now();
}
