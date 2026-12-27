// What the line on Home says, and where a tap on it leads. lib/home-safety.ts
// decides what is true, this only puts it into words. One thing at a time: a
// drive that was cut off comes before one that is stuck, Google Drive before
// iCloud Drive.
import type { PersonalCopy } from "./backup-status";
import { ltrIsolate } from "./bidi";
import { formatRelative } from "./format";
import type { SafetyView } from "./home-safety";
import { getLocale, t } from "./i18n";
import type { PersonalCloudProviderId } from "./personal-cloud-backup";

/** tick: safe. up: on its way. offline: waits for internet. wait: takes too
 *  long. ask: needs him. cloud: couldn't be read. Amber ones (wait, ask) always
 *  come with a button. */
export type SafetyMark = "tick" | "up" | "offline" | "wait" | "ask" | "cloud";
/** The id changes with what is said, not with the minutes that pass. */
export type SafetyText = { id: string; text: string };
export type SafetyTap =
  | { to: "backups" }
  | { to: "signIn" }
  | { to: "drive"; drive: PersonalCloudProviderId; connect: boolean };
export type SafetyWords = {
  mark: SafetyMark;
  answer: SafetyText;
  places: SafetyText;
  /** Belongs to the answer. */
  time?: string;
  /** Behind the places it still reads as the time of the answer. */
  timeMayFollow?: boolean;
  button?: SafetyText;
  tap: SafetyTap;
};

type Key = Parameters<typeof t>[0] extends infer K
  ? K extends `home.safety.${infer Name}`
    ? Name
    : never
  : never;

const say = (key: Key, vars?: Record<string, string>, when?: string): SafetyText => ({
  id: [key, ...Object.values(vars ?? {})].join(),
  text: t(`home.safety.${key}`, when ? { ...vars, when } : vars),
});
/** Names and times never break in two. */
const whole = (text: string) => text.replace(/ /g, "\u00a0");
const nameOf = ({ id }: PersonalCopy) =>
  ltrIsolate(whole(t(id === "googleDrive" ? "backups.googleDrive" : "backups.icloudDrive")));
const namesOf = (copies: PersonalCopy[]) =>
  copies.length > 1
    ? t("home.safety.both", { first: nameOf(copies[0]), second: nameOf(copies[1]) })
    : nameOf(copies[0]);
const comma = () => (getLocale() === "en" ? ", " : "، ");

export function safetyWords(
  view: SafetyView,
  copies: PersonalCopy[],
  offline: boolean,
  now: number,
): SafetyWords {
  const time = (at: number) =>
    whole(formatRelative(Math.min(at, now), now, { alwaysRelative: true }));
  /** All of them are at least as new as the oldest one. */
  const oldest = (of: PersonalCopy[]) => time(Math.min(...of.map(({ at }) => at ?? 0)));
  const drives = [...copies].sort((a, b) => (a.id < b.id ? -1 : 1));
  const having = (...states: PersonalCopy["state"][]) =>
    drives.filter(({ state }) => states.includes(state));
  const backups: SafetyTap = { to: "backups" };

  if (view.kind === "unknown")
    return { mark: "cloud", answer: say("unknown"), places: say("again"), tap: backups };
  if (view.kind === "signedOut")
    return {
      mark: "ask",
      answer: say("signedOut"),
      places: say("newStay"),
      button: say("signIn"),
      tap: { to: "signIn" },
    };

  const cut = having("paused")[0];
  const stuck = having("failing")[0];
  const drive = cut ?? stuck;
  const ask = drive && {
    places: say(cut ? "driveCut" : "driveOld", { drive: nameOf(drive) }),
    button: say(cut ? "connect" : "look"),
    tap: { to: "drive", drive: drive.id, connect: !!cut } as const,
  };
  // What is safe asks for nothing while there is no internet to do it with.
  const askNow = offline ? undefined : ask;

  if (view.kind === "cloud") {
    if (view.phase === "offline")
      return { mark: "offline", answer: say("offline"), places: say("whenOnline"), tap: backups };
    if (view.phase === "slow")
      return {
        mark: "wait",
        answer: say("slow"),
        places: say("notInCloud"),
        button: say("look"),
        tap: backups,
      };
    // A drive gets its new copy minutes later. The one it has stays true
    // meanwhile, so nothing here moves with every entry.
    const copied = having("saved", "pending");
    const first = having("waiting");
    const places = copied.length
      ? say("inCloudAndCopy", { drives: namesOf(copied) })
      : first.length
        ? say("thenDrives", { where: t("home.safety.inCloud"), drives: namesOf(first) })
        : say("inCloud");
    const where = { places, tap: backups };
    if (view.phase !== "safe") return { mark: "up", answer: say("saving"), ...(askNow ?? where) };
    return {
      mark: "tick",
      answer: say("safe"),
      time: time(view.at),
      // Behind a drive it would read as the time of that drive's copy.
      timeMayFollow: !copied.length && !first.length,
      ...(askNow ?? where),
    };
  }

  // Without an account the drives are the only copies there are.
  if (!drives.length)
    return {
      mark: "ask",
      answer: say("phone"),
      places: say("noCopy"),
      button: say("backUp"),
      tap: backups,
    };
  const saved = having("saved");
  const later = having("pending", "waiting");
  const made = drives.filter(({ at }) => at);
  if (saved.length) {
    const inDrives = say("inDrives", { drives: namesOf(saved) });
    return {
      mark: "tick",
      answer: say("safe"),
      time: oldest(saved),
      timeMayFollow: saved.length + later.length === 1,
      ...(askNow ?? {
        places: later.length
          ? say("thenDrives", { where: inDrives.text, drives: namesOf(later) })
          : inDrives,
        tap: backups,
      }),
    };
  }
  if (ask) {
    // The other drive still takes what is new.
    if (later.length)
      return { mark: "up", answer: say(made.length ? "copyLater" : "phone"), ...ask };
    if (!made.length)
      return {
        mark: "ask",
        answer: say("phone"),
        ...ask,
        places: cut ? ask.places : say("noCopy"),
      };
    return { mark: "ask", answer: say("copyStopped"), ...ask };
  }
  return made.length
    ? {
        mark: "up",
        answer: say("copyLater"),
        places: say("rest", { drives: namesOf(made) }, oldest(made)),
        tap: backups,
      }
    : {
        mark: "up",
        answer: say("phone"),
        places: say("laterInDrives", { drives: namesOf(later) }),
        tap: backups,
      };
}

/** The places, with the time behind them where it has no room of its own. */
export function placesWithTime({ places, time, timeMayFollow, button }: SafetyWords): SafetyText {
  return time && timeMayFollow && !button
    ? { id: `${places.id},time`, text: places.text + comma() + time }
    : places;
}

export function spokenSafety({ answer, places, time }: SafetyWords): string {
  const said = answer.text.replace(/…$/, "");
  return `${time ? said + comma() + time : said}. ${places.text}`;
}
