// What the live link's sheet shows, on the phone and on the website: which of
// its few faces, which line about trouble, and what can be pressed. The sheets
// draw it, lib/live-link.ts and the website's client talk to the server.
import type { LiveLinkReason, LiveLinkResult, LiveLinkReview, LiveLinkState } from "./live-link-model";
import type { LiveLinkKey } from "./live-link-copy";

export type LinkAction = "create" | "renew" | "off" | "notes_on" | "notes_off";

export type LinkMemory = {
  state: LiveLinkState | null;
  /** Only from the last answer, and only if that answer was good. */
  url: string | null;
  waiting: number;
  reason: LiveLinkReason | null;
  /** False while nothing at all is known. The phone always knows its own cache. */
  known: boolean;
  /** An answer has come since the sheet opened. */
  answered: boolean;
  /** Somebody else changed it before this wish arrived. Everything waits for a
   *  fresh look, and the old wish is never sent again by itself. */
  look: boolean;
  changed: boolean;
  elsewhere: boolean;
  renewed: boolean;
  offFailed: boolean;
  /** The same wish once more, after its answer was lost on the way. */
  again: { action: LinkAction; review: LiveLinkReview | string } | null;
};

export const startLink = (cached: LiveLinkState | null, known = true): LinkMemory => ({
  state: cached,
  url: null,
  waiting: 0,
  reason: null,
  known: known || !!cached,
  answered: false,
  look: false,
  changed: false,
  elsewhere: false,
  renewed: false,
  offFailed: false,
  again: null,
});

export function linkAnswer(
  before: LinkMemory,
  result: LiveLinkResult,
  action?: LinkAction,
): LinkMemory {
  const seen = before.state?.generation ?? 0;
  const next: LinkMemory = {
    ...before,
    url: null,
    waiting: result.waiting,
    reason: null,
    known: true,
    answered: true,
    again: null,
  };
  if (result.ok) {
    // An answer that was overtaken on the way says nothing about now.
    if (result.generation < seen) return before;
    const same = result.generation === seen;
    next.state = {
      active: result.active,
      showNotes: result.showNotes,
      generation: result.generation,
    };
    next.url = result.url;
    next.look = false;
    next.changed = !action && before.changed;
    next.elsewhere =
      !result.active && action !== "off" && (before.elsewhere || !!before.state?.active);
    next.renewed = action === "renew" || (!action && same && before.renewed);
    next.offFailed = !action && result.active && before.offFailed;
    if (!action && same) next.again = before.again;
    return next;
  }
  if (result.cached && result.cached.generation >= seen) next.state = result.cached;
  next.reason = result.reason;
  if (action) {
    next.changed = result.reason === "link_changed";
    next.renewed = false;
    next.elsewhere = false;
    next.offFailed = action === "off";
    next.look = next.changed;
    const review = result.attempt ?? result.requestId;
    if (review && (result.reason === "needs_internet" || result.reason === "unavailable") &&
        (next.state?.generation ?? 0) === seen)
      next.again = { action, review };
  } else next.again = before.again;
  return next;
}

/** The number the person saw when deciding, or the same wish after a lost answer. */
const linkReview = (memory: LinkMemory, action: LinkAction, seen: number) =>
  memory.again?.action === action && typeof memory.again.review === "object"
    ? memory.again.review
    : seen;
const linkRequest = (memory: LinkMemory, action: LinkAction) =>
  memory.again?.action === action && typeof memory.again.review === "string"
    ? memory.again.review
    : undefined;

export type LinkFace = "loading" | "new" | "on" | "off" | "closed" | "signIn" | "barred";
export type LinkNotice = { title?: LiveLinkKey; text: LiveLinkKey; calm?: boolean; retry?: boolean };
export type LinkView = {
  face: LinkFace;
  notice: LinkNotice | null;
  notes: boolean;
  /** Make, send, copy, show notes, new link: everything that opens the account. */
  can: boolean;
  /** Trouble that solves itself while the sheet is open. */
  waits: boolean;
};

export function linkView(memory: LinkMemory, linksOn = true): LinkView {
  const { state, reason, waiting } = memory;
  const active = !!state?.active;
  const waits = waiting > 0 || reason === "not_synced";
  const view: LinkView = {
    face: "new",
    notice: null,
    notes: !!state?.showNotes,
    can: !waits && !memory.look,
    waits,
  };
  if (reason === "sign_in_needed") return { ...view, face: "signIn", can: false };
  if (reason === "not_allowed" || (!linksOn && !active))
    return { ...view, face: "barred", can: false };
  if (!memory.known) return { ...view, face: "loading", can: false };
  if (active)
    view.face = !linksOn || (memory.answered && !reason && !waits && !memory.url) ? "closed" : "on";
  else if (state && state.generation > 0) view.face = "off";
  if (view.face === "closed") view.can = false;
  const on = active;
  // One line of trouble at most, the one that explains the grey button first.
  if (memory.offFailed && on && reason !== "link_changed")
    view.notice = { title: "stillOn", text: "stillOnSays" };
  else if (memory.changed) view.notice = { title: "changed", text: "changedSays", retry: memory.look };
  else if (waits)
    view.notice = {
      title: waiting === 1 ? "waitingOne" : waiting ? "waitingMany" : "waitingChange",
      text: on ? "waitingSend" : "waitingMake",
    };
  else if (reason === "needs_internet")
    view.notice = { title: "offline", text: on ? "offlineOn" : "offlineMake", retry: true };
  else if (reason) view.notice = { title: "failed", text: "failedSays", retry: true };
  else if (memory.elsewhere) view.notice = { text: "elsewhere" };
  else if (memory.renewed && on) view.notice = { text: "renewed", calm: true };
  return view;
}

export type LinkWay = "whatsapp" | "others" | "copy";
export type LinkBusy = LinkAction | LinkWay | "look";
export type LinkClient = {
  read: () => Promise<LiveLinkResult>;
  create: (review: LiveLinkReview) => Promise<LiveLinkResult>;
  renew: (review: LiveLinkReview) => Promise<LiveLinkResult>;
  off: (request?: string) => Promise<LiveLinkResult>;
  showNotes: (review: LiveLinkReview) => Promise<LiveLinkResult>;
  hideNotes: (request?: string) => Promise<LiveLinkResult>;
};

/** What the sheet does, one thing at a time. `redraw` runs after every change. */
export function linkDesk(client: LinkClient, start: LinkMemory, redraw: () => void) {
  let looks = 0;
  let gone = false;
  const tell = () => {
    if (!gone) redraw();
  };
  const learn = (result: LiveLinkResult, action?: LinkAction): LinkMemory => {
    if (!desk.open) return desk.memory;
    desk.memory = linkAnswer(desk.memory, result, action);
    tell();
    return desk.memory;
  };
  const work = async (what: LinkBusy, run: () => Promise<void>) => {
    if (!desk.open || desk.busy) return;
    desk.busy = what;
    // A look that is still on its way is older than what comes now.
    looks++;
    tell();
    try {
      await run();
    } finally {
      desk.busy = null;
      tell();
    }
  };
  const mutate = async (action: LinkAction, seen: number) => {
    const review = linkReview(desk.memory, action, seen);
    const request = linkRequest(desk.memory, action);
    const next = learn(
      await (action === "create"
        ? client.create(review)
        : action === "renew"
          ? client.renew(review)
          : action === "notes_on"
            ? client.showNotes(review)
            : action === "notes_off"
              ? client.hideNotes(request)
              : client.off(request)),
      action,
    );
    // Hiding notes may withhold the URL for an unsent customer change even
    // when there are zero pending tallies. Read once to distinguish that
    // from a suspended link. Never repeat the mutation.
    const withheld = action === "notes_off" && !next.reason && !next.url && !next.waiting;
    return (next.look || withheld) && desk.open ? learn(await client.read()) : next;
  };
  const desk = {
    memory: start,
    busy: null as LinkBusy | null,
    /** The sheet is on the screen. After that nothing is handed to another app. */
    open: true,
    /** Quietly, behind what is shown. Anything the person does goes before it. */
    async look() {
      if (desk.busy || !desk.open) return;
      const turn = ++looks;
      const result = await client.read();
      if (turn === looks && desk.open) learn(result);
    },
    again: () =>
      work("look", async () => {
        learn(await client.read());
      }),
    change: (action: Exclude<LinkAction, "create">, seen = 0) =>
      work(action, async () => {
        await mutate(action, seen);
      }),
    /** Hands the address over, and makes the link first if there is none. */
    send: (
      way: LinkWay,
      hand: (url: string) => Promise<unknown>,
      make = false,
      reviewed?: number,
    ) =>
      work(make ? "create" : way, async () => {
        let now = desk.memory;
        const seen = now.state?.generation ?? 0;
        if (!linkView(now).can || (reviewed !== undefined && seen !== reviewed)) return;
        if (make) {
          now = await mutate("create", seen);
          // A conflict refresh is for review, never permission to send.
          if (now.changed) return;
        } else if (!now.url) {
          now = learn(await client.read());
          if (now.state?.generation !== seen) return;
        }
        if (!desk.open || !now.url || !linkView(now).can) return;
        await hand(now.url).catch(() => undefined);
      }),
    enter() {
      desk.open = true;
      gone = false;
    },
    leave() {
      looks++;
      desk.open = false;
      gone = true;
    },
  };
  return desk;
}
