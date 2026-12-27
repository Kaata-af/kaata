export type LiveLinkReason =
  | "needs_internet"
  | "sign_in_needed"
  | "not_allowed"
  | "not_synced"
  | "link_changed"
  | "unavailable";

export type LiveLinkState = { active: boolean; showNotes: boolean; generation: number };
export type LiveLinkAttempt = Readonly<{ requestId: string; expectedGeneration: number }>;
export type LiveLinkReview = number | LiveLinkAttempt;
export type LiveLinkResult = { requestId: string | null; attempt: LiveLinkAttempt | null } & (
  | ({ ok: true; url: string | null; waiting: number } & LiveLinkState)
  | { ok: false; reason: LiveLinkReason; waiting: number; cached: LiveLinkState | null }
);

export type Action = "create" | "renew" | "off" | "notes_on" | "notes_off";

// A first attempt takes the generation shown when the person decided. A
// retry carries that same value, even after a later read changed the cache.
export function liveLinkRequest(
  action: Action | undefined,
  review: LiveLinkReview | string | undefined,
  uuid: () => string,
) {
  if (!action) return { requestId: null, attempt: null };
  if (action === "off" || action === "notes_off")
    return { requestId: typeof review === "string" ? review : uuid(), attempt: null };
  const expectedGeneration =
    typeof review === "number"
      ? review
      : typeof review === "object"
        ? review?.expectedGeneration
        : undefined;
  if (
    expectedGeneration === undefined ||
    !Number.isSafeInteger(expectedGeneration) ||
    expectedGeneration < 0
  )
    return { requestId: null, attempt: null };
  const requestId = typeof review === "object" ? review.requestId : uuid();
  return { requestId, attempt: { requestId, expectedGeneration } };
}

export type WireState = {
  url: string | null;
  generation: number;
  active: boolean;
  show_notes: boolean;
};

export function validState(
  body: WireState | null,
  backend: string,
  action?: Action,
): body is WireState {
  if (!body || !Number.isSafeInteger(body.generation) || body.generation < 0) return false;
  if (typeof body.active !== "boolean" || typeof body.show_notes !== "boolean") return false;
  if (!body.active) return !body.show_notes && body.url === null && (!action || action === "off");
  if (action === "off" || body.generation === 0) return false;
  if (body.url === null) return !action; // suspended, still revocable
  if (typeof body.url !== "string") return false;
  if (action === "notes_on" && !body.show_notes) return false;
  if (action === "notes_off" && body.show_notes) return false;
  try {
    const url = new URL(body.url);
    return (
      (url.origin === new URL(backend).origin ||
        /^https:\/\/(?:(?:www|api|bill)\.)?kaata\.af$/.test(url.origin)) &&
      body.url === url.origin + url.pathname &&
      /^\/v3\/live\/[a-zA-Z0-9_-]{32}$/.test(url.pathname)
    );
  } catch {
    return false;
  }
}
