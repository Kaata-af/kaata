// What went wrong with a correction, in words.
import {
  refusalText,
  sharedRefusal,
  type RecordRights,
  type RefusalContext,
} from "../../lib/mobile-domain";
import { WebApiError } from "../../lib/web-auth";
import { outboxProblem } from "../../lib/web-outbox";
import { workspaceCopy } from "./copy";
import type { TallyWords } from "./tally-words";
import { notKept } from "./unsent-copy";

/** Its message is already a sentence in the person's language. */
export class TallyProblem extends Error {}

type Reason = Parameters<typeof refusalText>[0];

/** A typed no from `web-entry-corrections.ts`. */
export function refusedText(words: TallyWords, reason: Reason, context: RefusalContext): string {
  // This browser could keep nothing, because an old page still holds the store.
  if (reason === "storage" && outboxProblem() === "close_other_tab")
    return workspaceCopy[words.lang].closeOtherTab;
  return words.text(refusalText(reason, context));
}

export const problemCode = (cause: unknown): string => {
  if (cause instanceof WebApiError && cause.status === 0) return "network";
  const code = (cause as { code?: unknown } | null)?.code;
  return typeof code === "string" ? code : "";
};

/** The server may have it already, so the same request goes out once more. */
export const maybeSaved = (cause: unknown) =>
  !(cause instanceof WebApiError) || cause.status === 0 || cause.status >= 500;

/** What the server said to a change, a request or an answer on a shared tally. */
export function sharedProblem(
  words: TallyWords,
  cause: unknown,
  context: {
    name: string;
    rights?: RecordRights;
    direct?: boolean;
    /** Only the other side answers a request or a change of mine. This was my own
     *  answer, or an account without answers. */
    noAnswer?: boolean;
  },
): { text: string; linked: boolean } {
  const { lang } = words;
  const c = workspaceCopy[lang];
  const code = problemCode(cause);
  const linked = code === "correction_stock" || code === "correction_cash";
  const said =
    code === "close_other_tab"
      ? c.closeOtherTab
      : code === "too_late"
        ? words.edit("sentAlready")
        : cause instanceof WebApiError && cause.status === 401
          ? c.sessionEnded
          : notKept(cause, lang);
  // They took it back, or somebody else here has answered.
  if (context.noAnswer && /_conflict$|^stale_review$/.test(code))
    return { text: words.edit("changedElsewhere"), linked };
  return {
    text:
      said ??
      words.text(sharedRefusal(code === "permission_denied" ? "role_insufficient" : code, context).text),
    linked,
  };
}
