// What the Backups page says about the kaatas together and about each place
// they are saved in. The states and words are those of the line on Home, so the
// two never disagree.
import type { KaataSafety, PersonalCopy, UnsentReason } from "./backup-status";
import { bidiIsolate } from "./direction";
import type { SafetyNote, SafetyView } from "./home-safety";
import { safetyWords, type SafetyMark, type SafetyWords } from "./home-safety-words";
import { t } from "./i18n";
import type { PersonalCloudStatus } from "./personal-cloud-backup";

/** Bad internet comes and goes. Only a copy this old makes it a problem. */
const OLD_COPY_MS = 24 * 60 * 60_000;
const PASSING_ERRORS = new Set<PersonalCloudStatus["error"]>([
  "offline",
  "providerFailed",
  "busy",
  "sessionChanged",
  "ownershipUnavailable",
  "empty",
  "noOwnedVaults",
]);

export function copyState(
  { error, pending, changed }: Pick<PersonalCloudStatus, "error" | "pending" | "changed">,
  at: number | undefined,
): PersonalCopy["state"] {
  const failing =
    error !== undefined &&
    (!PASSING_ERRORS.has(error) || (at !== undefined && Date.now() - at > OLD_COPY_MS));
  return error === "reconnect"
    ? "paused"
    : failing
      ? "failing"
      : !at
        ? "waiting"
        : pending || changed
          ? "pending"
          : "saved";
}

/** off: not switched on, which is a choice and not a problem. */
export type PlaceMark = SafetyMark | "off";
export type PlaceTone = "good" | "attention" | "quiet";
/** `at` is the last copy that really arrived. */
export type PlaceState = { mark: PlaceMark; text: string; at?: number };

export function toneOf(mark: PlaceMark): PlaceTone {
  return mark === "tick" ? "good" : mark === "ask" || mark === "wait" ? "attention" : "quiet";
}

const unknown = (): PlaceState => ({ mark: "cloud", text: t("backups.statusUnknown") });

/** A signed-out phone keeps its old copy, but nothing new is added to it. */
export function drivePlace(
  status: PersonalCloudStatus | undefined,
  { read, signedOut }: { read: boolean; signedOut: boolean },
): PlaceState {
  if (!read) return unknown();
  if (!status) return { mark: "off", text: t("backups.state.off") };
  // A copy that still waits to upload isn't a backup yet.
  const at = status.pending ? status.confirmed?.at : (status.savedAt ?? status.confirmed?.at);
  const state = copyState(status, at);
  if (state === "paused") return { mark: "ask", text: t("backups.state.cut"), at };
  if (status.running) return { mark: "up", text: t("backups.backingUp"), at };
  if (state === "failing" || (signedOut && at))
    return { mark: "ask", text: t("home.safety.copyStopped"), at };
  if (state === "waiting") return { mark: "up", text: t("backups.noBackupYet") };
  if (state === "pending") return { mark: "up", text: t("home.safety.copyLater"), at };
  return { mark: "tick", text: t("backups.state.saved"), at };
}

/** One kaata as Home sees it. */
export type SeenKaata = { id?: string; note: SafetyNote | null; view: SafetyView | null };
type CloudVault = {
  id: string;
  name: string;
  lastPushAt: number | null;
  pending: boolean;
  why?: UnsentReason;
  notSentTo?: string;
  canSend?: boolean;
};

function severity({ view }: SeenKaata): number {
  if (!view || view.kind === "unknown") return 3;
  if (view.kind !== "cloud") return 5;
  return { safe: 0, saving: 1, offline: 2, slow: 4 }[view.phase];
}
/** The kaata that is worst off speaks for all of them. The open one comes first. */
export const worstOf = (seen: SeenKaata[]): SeenKaata | undefined =>
  seen.reduce<SeenKaata | undefined>(
    (worst, next) => (!worst || severity(next) > severity(worst) ? next : worst),
    undefined,
  );

const latest = (times: (number | null | undefined)[]) =>
  Math.max(0, ...times.map((at) => at ?? 0)) || undefined;
const cloudTime = (seen: SeenKaata[], vaults: Pick<CloudVault, "lastPushAt">[]) =>
  latest([
    ...vaults.map(({ lastPushAt }) => lastPushAt),
    ...seen.map(({ view }) => (view?.kind === "cloud" && view.phase === "safe" ? view.at : null)),
  ]);

export function cloudPlace(
  seen: SeenKaata[],
  vaults: CloudVault[] | null,
  signedIn: boolean,
): PlaceState {
  const worst = worstOf(seen);
  if (worst?.view?.kind === "signedOut") return { mark: "ask", text: t("home.safety.signedOut") };
  if (!signedIn) return { mark: "off", text: t("backups.state.off") };
  if (!vaults) return unknown();
  if (!worst) return { mark: "off", text: t("backups.noKaatas") };
  const at = cloudTime(seen, vaults);
  if (worst.view?.kind !== "cloud") return { ...unknown(), at };
  const { phase } = worst.view;
  if (phase === "safe") return { mark: "tick", text: t("backups.state.saved"), at };
  const mark = phase === "saving" ? "up" : phase === "slow" ? "wait" : "offline";
  // The time of another kaata, or of an older entry, would read as if this had arrived.
  return { mark, text: t(`home.safety.${phase}`) };
}

/** One kaata in the list below Kaata Cloud. */
export function kaataMark(
  { pending, lastPushAt }: Pick<CloudVault, "pending" | "lastPushAt">,
  seen?: SeenKaata,
): PlaceMark {
  if (!pending) return lastPushAt ? "tick" : "off";
  const phase = seen?.view?.kind === "cloud" ? seen.view.phase : null;
  return phase === "slow" ? "wait" : phase === "offline" ? "offline" : "up";
}

/** Whether another try could send something. Unknown counts as yes. */
export const sendable = (unsent: Pick<CloudVault, "canSend">[]) =>
  !unsent.length || unsent.some(({ canSend }) => canSend !== false);

/** What comes first when several kaatas wait for different reasons. */
const REASONS: UnsentReason[] = [
  "refused",
  "clock",
  "account",
  "declined",
  "unreachable",
  "later",
  "queued",
  "files",
];

/** Why one kaata, or several, isn't complete in Kaata Cloud yet. Internet helps
 * only what can still be sent. */
export function unsentText(
  vaults: Pick<CloudVault, "why" | "notSentTo" | "canSend">[],
  offline: boolean,
): string {
  if (offline && sendable(vaults)) return t("home.safety.whenOnline");
  const why = REASONS.find((reason) => vaults.some((vault) => vault.why === reason)) ?? "queued";
  // Only the page of that customer shows it, so without the name nobody would find it.
  const [refused, another] = vaults.filter((vault) => vault.why === "refused");
  return refused?.notSentTo && !another && why === "refused"
    ? t("backups.why.refusedOf", { name: bidiIsolate(refused.notSentTo) })
    : t(`backups.why.${why}`);
}

/** Up to when everything of a kaata had arrived. Beside something unsent a moment
 * ago says nothing. */
export function safeUntil(seen: SeenKaata | undefined, now: number): number | undefined {
  const at = seen?.note?.safeAt;
  return at && now - at >= 60_000 ? at : undefined;
}

const nameOf = ({ name }: CloudVault) => t("backups.kaataName", { name: bidiIsolate(name) });
function whose(unsent: CloudVault[], vaults: CloudVault[]): string | undefined {
  if (!unsent.length || vaults.length < 2) return;
  const [first, second] = unsent;
  const names =
    unsent.length === 1
      ? nameOf(first)
      : unsent.length === 2
        ? t("home.safety.both", { first: nameOf(first), second: nameOf(second) })
        : t("backups.unsent.more", { name: nameOf(first), count: String(unsent.length - 1) });
  const others = vaults.filter((vault) => !unsent.includes(vault));
  return t(
    others.length && others.every(({ pending, lastPushAt }) => !pending && lastPushAt)
      ? "backups.unsent.onlyIn"
      : "backups.unsent.in",
    { names },
  );
}

export type Headline = {
  words: SafetyWords;
  /** The last backup anywhere, only while nothing waits for Kaata Cloud. */
  at?: number;
  /** Which kaatas it is about, when there are several. */
  who?: string;
  /** Instead of the places while something is on its way. */
  why?: string;
  /** Everything up to this moment had arrived. */
  until?: number;
  /** Another try could send something. */
  canSend?: boolean;
};

const copiesOf = (answer: KaataSafety | null | undefined) =>
  (answer && "copies" in answer && answer.copies) || [];

/** The answer for all kaatas: when the last backup arrived, or what is still here,
 * in which kaata and why. */
export function backupHeadline(
  seen: SeenKaata[],
  places: PlaceState[],
  vaults: CloudVault[] | null,
  offline: boolean,
  now: number,
): Headline | null {
  const worst = worstOf(seen);
  if (!worst) return null;
  const words = safetyWords(
    worst.view ?? { kind: "unknown" },
    copiesOf(worst.note?.answer),
    offline,
    now,
  );
  if (worst.view?.kind !== "cloud" || worst.view.phase === "safe")
    return { words, at: latest(places.map(({ at }) => at)) };
  const { phase } = worst.view;
  const of = (id: string) => seen.find((kaata) => kaata.id === id);
  const unsent = (vaults ?? []).filter((vault) => {
    const view = vault.pending ? of(vault.id)?.view : null;
    return view?.kind === "cloud" && view.phase === phase;
  });
  return {
    words,
    who: whose(unsent, vaults ?? []),
    // A drive that was cut off has its own words and its own button.
    why:
      words.tap.to === "drive"
        ? undefined
        : phase === "saving"
          ? t("backups.why.sending")
          : unsentText(unsent, phase === "offline"),
    // For a photo the amounts are there already, which says more.
    until:
      unsent.length === 1 && unsent[0].why !== "files"
        ? safeUntil(of(unsent[0].id), now)
        : undefined,
    canSend: sendable(unsent),
  };
}
