// Shared wire validation and conflict rules. No native or browser dependencies.
const uuid = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/;
export type SentInvitation = {
  invite_id: string;
  role: "manager" | "editor" | "clerk" | "viewer";
  custom_role_name?: string;
  invited_at: string;
  expires_at: string;
  can_withdraw: boolean;
} & (
  | { kind: "account"; account_id: string; name?: string; picture_url?: string }
  | { kind: "link" }
);

export type WithdrawMemberInvitationResult =
  | { ok: true }
  | {
      ok: false;
      reason:
        | "already_accepted"
        | "already_ended"
        | "not_allowed"
        | "session_changed"
        // A server from before 3.2.0 has no such route.
        | "unsupported"
        | "unavailable";
    };

export function withdrawalFailure(status: number, code: string): WithdrawMemberInvitationResult {
  if (code === "invite_already_accepted") return { ok: false, reason: "already_accepted" };
  if (code === "invite_ended") return { ok: false, reason: "already_ended" };
  if (status === 403) return { ok: false, reason: "not_allowed" };
  if (status === 401) return { ok: false, reason: "session_changed" };
  if (!code && (status === 404 || status === 405)) return { ok: false, reason: "unsupported" };
  return { ok: false, reason: "unavailable" };
}

export function validInviteId(id: string) {
  return uuid.test(id) || /^link_[1-9][0-9]*$/.test(id);
}

// Optional fields from a new server must never break recovery on an old one.
export function parseVaultProfiles(row: {
  sent_invitations?: SentInvitation[];
  members?: { picture_url?: string; custom_role_name?: string }[] | null;
}) {
  if (Array.isArray(row.members)) {
    for (const member of row.members) {
      if (!member || typeof member !== "object") continue;
      if (typeof member.picture_url !== "string") delete member.picture_url;
      if (typeof member.custom_role_name !== "string") delete member.custom_role_name;
    }
  }
  if (!Array.isArray(row.sent_invitations)) {
    delete row.sent_invitations;
    return;
  }
  row.sent_invitations = row.sent_invitations.filter(
    (i) =>
      i &&
      typeof i.invite_id === "string" &&
      ((i.kind === "account" &&
        uuid.test(i.invite_id) &&
        uuid.test(i.account_id) &&
        (i.name === undefined || typeof i.name === "string") &&
        (i.picture_url === undefined || typeof i.picture_url === "string")) ||
        (i.kind === "link" && /^link_[1-9][0-9]*$/.test(i.invite_id))) &&
      (i.custom_role_name === undefined || typeof i.custom_role_name === "string") &&
      ["manager", "editor", "clerk", "viewer"].includes(i.role) &&
      typeof i.can_withdraw === "boolean" &&
      typeof i.invited_at === "string" &&
      Number.isFinite(Date.parse(i.invited_at)) &&
      typeof i.expires_at === "string" &&
      Number.isFinite(Date.parse(i.expires_at)),
  );
}

export type SharedCustomerPreference = {
  relationship_id: string;
  hidden: boolean;
  changed_at_ms: number;
  mutation_id: string;
  has_new_activity: boolean;
  pending_for_you: boolean;
};
export type HiddenSharedCustomerState = SharedCustomerPreference & { queued: boolean };
export type PreferenceRows = HiddenSharedCustomerState[];

function valid(row: SharedCustomerPreference) {
  return (
    row &&
    uuid.test(row.relationship_id) &&
    uuid.test(row.mutation_id) &&
    typeof row.hidden === "boolean" &&
    Number.isSafeInteger(row.changed_at_ms) &&
    row.changed_at_ms > 0 &&
    typeof row.has_new_activity === "boolean" &&
    typeof row.pending_for_you === "boolean"
  );
}

export function readPreferences(raw: string | null): PreferenceRows {
  try {
    const rows = raw && JSON.parse(raw);
    if (Array.isArray(rows)) return rows.filter((r) => valid(r) && typeof r.queued === "boolean");
  } catch {
    /* A corrupt local preference must not prevent Home from opening. */
  }
  return [];
}

export function stagePreference(
  rows: PreferenceRows,
  id: string,
  hidden: boolean,
  mutation: string,
) {
  if (!uuid.test(id)) throw new Error("invalid_relationship");
  const previous = rows.find((row) => row.relationship_id === id);
  const next: HiddenSharedCustomerState = {
    relationship_id: id,
    hidden,
    mutation_id: mutation,
    queued: true,
    changed_at_ms: Math.max(Date.now(), (previous?.changed_at_ms ?? 0) + 1),
    has_new_activity: false,
    pending_for_you: false,
  };
  return [...rows.filter((row) => row !== previous), next];
}

export function hiddenIds(rows: PreferenceRows): ReadonlySet<string> {
  return new Set(rows.filter((r) => r.hidden).map((r) => r.relationship_id));
}

export type UpdateRows = (
  edit: (rows: PreferenceRows) => PreferenceRows,
) => Promise<PreferenceRows>;
type Request = (method: "GET" | "PUT", path: string, body?: unknown) => Promise<unknown>;

// One in-flight pass and at most one trailing pass per sign-in and vault.
// Coalesce scheduler ticks while an offline request is timing out.
const flights = new Map<string, { again: boolean; refresh: boolean; done: Promise<void> }>();
export function syncPreferences(
  scope: string,
  vault: string,
  update: UpdateRows,
  request: Request,
  refresh: boolean,
): Promise<void> {
  const running = flights.get(scope);
  if (running) {
    running.again = true;
    running.refresh ||= refresh;
    return running.done;
  }
  const flight = { again: false, refresh, done: Promise.resolve() };
  flights.set(scope, flight);
  flight.done = (async () => {
    try {
      do {
        const pull = flight.refresh;
        flight.again = flight.refresh = false;
        await syncOnce(vault, update, request, pull);
      } while (flight.again);
    } finally {
      flights.delete(scope);
    }
  })();
  return flight.done;
}

// Each scope runs one flush at a time. An edit made while a response is in
// flight stays queued, even when it changes the same relationship back.
async function syncOnce(vault: string, update: UpdateRows, request: Request, refresh: boolean) {
  const path = "/v1/vaults/" + encodeURIComponent(vault) + "/shared-customer-list-preferences";
  const pending = (await update((rows) => rows)).filter((row) => row.queued);
  for (const item of pending) {
    const { relationship_id, hidden, mutation_id, changed_at_ms } = item;
    let winner: SharedCustomerPreference | null;
    try {
      winner = (await request("PUT", path + "/" + relationship_id, {
        hidden,
        mutation_id,
        changed_at_ms,
      })) as SharedCustomerPreference;
      if (
        !valid(winner) ||
        winner.relationship_id !== relationship_id ||
        winner.changed_at_ms < changed_at_ms
      )
        throw new Error("invalid_preference");
    } catch (error) {
      const { code, status } = (error ?? {}) as { code?: string; status?: number };
      if (code === "not_member" || code === "vault_purged") return update(() => []);
      if (status === 403) return;
      if (code === "not_shared_customer") winner = null;
      else if (!status || status === 401 || status === 429 || status >= 500) return;
      else continue; // Rolling deployment or clock ahead. Keep the queued edit.
    }
    await update((rows) =>
      rows.flatMap((r) =>
        r.mutation_id !== mutation_id ? [r] : winner ? [{ ...winner, queued: false }] : [],
      ),
    );
  }
  if (!refresh) return;
  let response;
  try {
    response = (await request("GET", path)) as { preferences: SharedCustomerPreference[] };
  } catch (error) {
    const { code, status } = (error ?? {}) as { code?: string; status?: number };
    if (code === "not_member" || code === "vault_purged") return update(() => []);
    if (status === 403) return;
    throw error;
  }
  if (!Array.isArray(response?.preferences) || !response.preferences.every(valid))
    throw new Error("invalid_preferences");
  return update((rows) => {
    const local = rows.filter((r) => r.queued);
    const ids = new Set(local.map((r) => r.relationship_id));
    return [
      ...local,
      ...response.preferences
        .filter((r) => !ids.has(r.relationship_id))
        .map((r) => ({ ...r, queued: false })),
    ];
  });
}
