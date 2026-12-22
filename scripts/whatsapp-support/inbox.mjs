import { randomUUID } from "node:crypto";
import { triage } from "./policy.mjs";
import { createTransport, profiles } from "./transport.mjs";

export const intervalMs = 6 * 60 * 1000;
const review = (reason) => ({ status: "review", reason });
const draft = (text) => ({ status: "draft", draft: Object.freeze({ id: randomUUID(), text }) });

export class Inbox {
  #transport;
  #states = new Map();
  #sent = 0;
  #sending = false;
  #checking = false;
  #refine;
  #attempts = 0;
  #limit;

  constructor({ clock = Date.now, refine, limit = 1000 } = {}) {
    this.#transport = createTransport(clock);
    this.#refine = refine;
    if (!Number.isInteger(limit) || limit < 0 || limit > 1000)
      throw new Error("Invalid demo limit.");
    this.#limit = limit;
  }

  subscription(id) {
    return { id, ...this.#transport.profile(id), source: "fictional" };
  }

  get(id) {
    const { allowed, ...thread } = this.#transport.read(id);
    const answered = thread.messages.at(-1).direction === "out";
    const state = this.#states.get(id);
    if (answered) return { ...thread, status: "answered" };
    if (state?.status === "review") return { ...thread, ...state };
    if (!allowed) return { ...thread, ...review("The 24-hour reply window is closed.") };
    if (this.#sent >= this.#limit)
      return { ...thread, ...review("The simulated reply budget is exhausted.") };
    return { ...thread, ...(state ?? { status: "new" }) };
  }

  snapshot() {
    const chats = Array.from(profiles.keys(), (id) => this.get(id));
    chats.sort((a, b) => b.messages.at(-1).at.localeCompare(a.messages.at(-1).at));
    return { chats, sentCount: this.#sent, limit: this.#limit };
  }

  search(query) {
    return this.#transport.search(query).map((m) => ({
      id: m.conversation_id,
      name: m.name,
      direction: m.direction,
      text: m.text,
      at: m.at,
    }));
  }

  receive(id, text, key = randomUUID()) {
    if (this.#sending) throw new Error("Finish the simulation first.");
    const added = this.#transport.receive(id, key, text);
    // Human handoffs stay with the owner even if more messages arrive.
    if (added && this.#states.get(id)?.status !== "review") this.#states.delete(id);
    return added;
  }

  async check({ useModel = true } = {}) {
    if (this.#checking) throw new Error("An inbox check is already in progress.");
    this.#checking = true;
    try {
      const attemptsBefore = this.#attempts;
      const processed = [];
      for (const id of profiles.keys()) {
        const chat = this.get(id);
        if (chat.status !== "new") continue;
        const last = chat.messages.at(-1).id;
        const result = triage(chat.messages);
        let next;
        if (chat.messages.length >= 100) {
          next = review("Read the longer conversation manually.");
        } else if (result.action === "review") {
          next = review(result.reason);
        } else if (!useModel || !this.#refine) {
          next = draft(result.text);
        } else if (this.#attempts >= 10) {
          next = review("The demo has reached its Codex limit.");
        } else {
          this.#attempts++;
          try {
            // Only a fixed, public FAQ answer may leave the process in opt-in mode.
            const text = (await this.#refine(result.text)).trim();
            next =
              text && text.length <= 1000 && !/^HOLD\b/i.test(text)
                ? draft(text)
                : review("Codex held this reply for review.");
          } catch {
            next = review("Drafting unavailable. Review manually.");
          }
        }
        const current = this.get(id);
        if (current.status !== "new" || current.messages.at(-1).id !== last) continue;
        this.#states.set(id, next);
        processed.push({ id, status: next.status });
      }
      return {
        processed,
        modelCallsAttempted: this.#attempts - attemptsBefore,
        sessionAttempts: this.#attempts,
      };
    } finally {
      this.#checking = false;
    }
  }

  flag(id) {
    if (this.#sending) throw new Error("Finish the simulation first.");
    const current = this.get(id);
    if (current.status === "answered") throw new Error("This thread has already been answered.");
    if (this.#states.get(id)?.status !== "review")
      this.#states.set(id, review("Matee will take this conversation."));
  }

  #requireDraft(id, draftId) {
    if (this.#sending) throw new Error("Finish the simulation first.");
    const chat = this.get(id);
    if (chat.status !== "draft" || chat.draft.id !== draftId) {
      throw new Error("Draft unavailable or changed. Read the latest conversation.");
    }
    return chat.draft;
  }

  edit(id, draftId, text) {
    this.#requireDraft(id, draftId);
    this.#states.set(id, draft(text));
    return this.get(id).draft;
  }

  async reply(id, draftId) {
    const current = this.#requireDraft(id, draftId);
    this.#sending = true;
    try {
      const messageId = await this.#transport.simulate(id, current.text);
      this.#states.delete(id);
      this.#sent++;
      return { id, messageId, simulated: true, delivered: false };
    } finally {
      this.#sending = false;
    }
  }
}

// The owner of the process explicitly starts and stops this timer.
export function watch(inbox, onError) {
  let busy = false;
  const timer = setInterval(async () => {
    if (busy) return;
    busy = true;
    try {
      await inbox.check();
    } catch (error) {
      onError(error);
    } finally {
      busy = false;
    }
  }, intervalMs);
  timer.unref();
  return () => clearInterval(timer);
}
