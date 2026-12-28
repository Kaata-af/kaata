// What the Backups page says about the kaatas together and about each place
// they are saved in. The states and words are those of the line on Home, so the
// two never disagree.
import type { KaataSafety, PersonalCopy } from "./backup-status";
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
type CloudVault = { id: string; name: string; lastPushAt: number | null; pending: boolean };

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
  return { mark, text: t(`home.safety.${phase}`), at };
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

const copiesOf = (answer: KaataSafety | null | undefined) =>
  (answer && "copies" in answer && answer.copies) || [];

/** The kaatas the answer is about, while something is still on its way. */
function unsentAt({ view }: SeenKaata, seen: SeenKaata[], vaults: CloudVault[]): CloudVault[] {
  if (view?.kind !== "cloud" || view.phase === "safe") return [];
  return vaults.filter((vault) => {
    const own = vault.pending ? seen.find(({ id }) => id === vault.id)?.view : null;
    return own?.kind === "cloud" && own.phase === view.phase;
  });
}

/** The answer for all kaatas, which of them it is about, and when the last backup
 * arrived anywhere. */
export function backupHeadline(
  seen: SeenKaata[],
  places: PlaceState[],
  vaults: CloudVault[] | null,
  offline: boolean,
  now: number,
): { words: SafetyWords; at?: number; who?: string } | null {
  const worst = worstOf(seen);
  if (!worst) return null;
  return {
    words: safetyWords(
      worst.view ?? { kind: "unknown" },
      copiesOf(worst.note?.answer),
      offline,
      now,
    ),
    at: latest(places.map(({ at }) => at)),
    who: whose(unsentAt(worst, seen, vaults ?? []), vaults ?? []),
  };
}
