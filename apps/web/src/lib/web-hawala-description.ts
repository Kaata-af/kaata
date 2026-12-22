import type { Lang } from "./language";
import type { WebEntry } from "./web-ledger";

function field(value: unknown, limit: number): string | null {
  if (typeof value !== "string" || /[\p{Cc}\p{Cs}\u2028\u2029]/u.test(value)) return null;
  // Older contacts can include direction marks copied with the name. The
  // rendered line sets its own direction and must remain safe to share.
  const text = value.replace(/\p{Bidi_Control}/gu, "").trim();
  return text && Array.from(text).length <= limit ? text : null;
}

// The caller checks current journal access. Never infer either name or the
// settlement method from the signed reference or the direction of a correction.
export function hawalaDescription(entry: WebEntry, lang: Lang): string | null {
  const detail = entry.hawala_description;
  if (!entry.hawala_id || entry.is_deleted || !detail) return null;
  const sender = field(detail.sender, 100);
  const recipient = field(detail.recipient, 100);
  const { sender_account: fromAccount, recipient_account: toAccount } = detail;
  if (!sender || !recipient || typeof fromAccount !== "boolean" || typeof toAccount !== "boolean")
    return null;

  const route = describeRoute(lang, sender, recipient, fromAccount, toAccount);
  const destination = field(detail.destination, 80);
  return destination ? `${route} · ${destination}` : route;
}

function describeRoute(
  lang: Lang,
  sender: string,
  recipient: string,
  fromAccount: boolean,
  toAccount: boolean,
) {
  if (lang === "fa") {
    const from = fromAccount ? `از حساب ${sender}` : `نقد از ${sender}`;
    if (toAccount) return `${from} به حساب ${recipient}`;
    return fromAccount ? `${from} به ${recipient} به‌صورت نقدی` : `${from} به ${recipient}`;
  }
  if (lang === "ps") {
    const from = fromAccount ? `د ${sender} له حسابه` : `له ${sender} څخه`;
    if (!toAccount) return `${from} ${recipient} ته په نغدو`;
    return `${from}${fromAccount ? "" : " په نغدو"} د ${recipient} حساب ته`;
  }
  const from = fromAccount ? `From ${sender}’s account` : `Cash from ${sender}`;
  if (toAccount) return `${from} to ${recipient}’s account`;
  return fromAccount ? `${from} to ${recipient} in cash` : `${from} to ${recipient}`;
}
