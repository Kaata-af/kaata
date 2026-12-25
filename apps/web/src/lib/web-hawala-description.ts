import type { Lang } from "./language";
import type { WebEntry } from "./web-ledger";

export type HawalaDetails = NonNullable<WebEntry["hawala_description"]>;

function field(value: unknown, limit: number): string | null {
  if (typeof value !== "string" || /[\p{Cc}\p{Cs}\u2028\u2029]/u.test(value)) return null;
  // Older contacts can include direction marks copied with the name. The
  // rendered line sets its own direction and must remain safe to share.
  const text = value
    .replace(/\p{Bidi_Control}/gu, "")
    .replace(/\s+/gu, " ")
    .trim();
  return text && Array.from(text).length <= limit ? text : null;
}

// The caller checks current journal access. Never infer either name or the
// settlement method from the signed reference or the direction of a correction.
export function hawalaDescription(entry: WebEntry, lang: Lang): string | null {
  const detail = entry.hawala_description;
  if (!entry.hawala_id || entry.is_deleted || !detail) return null;
  if (
    !field(detail.sender, 100) ||
    !field(detail.recipient, 100) ||
    typeof detail.sender_account !== "boolean" ||
    typeof detail.recipient_account !== "boolean"
  )
    return null;
  return describeHawala(lang, detail);
}

// Whose money went where, such as “From Ahmad’s account to Karim in cash ·
// Herat”. A form that is still being filled in gets the part it already knows.
export function describeHawala(lang: Lang, details: HawalaDetails): string {
  const route = describeRoute(
    lang,
    field(details.sender, 100),
    field(details.recipient, 100),
    details.sender_account,
    details.recipient_account,
  );
  const line = (...places: (string | null)[]) =>
    [route, places.filter(Boolean).join(lang === "en" ? ", " : "، ")].filter(Boolean).join(" · ");
  const destination = field(details.destination, 80);
  const whole = line(destination, field(details.district, 80));
  // A bill has no room for the district beside two very long names.
  return whole.length <= 300 ? whole : line(destination);
}

function describeRoute(
  lang: Lang,
  sender: string | null,
  recipient: string | null,
  fromAccount: boolean,
  toAccount: boolean,
) {
  let from = "";
  let to = "";
  // Cash is said once. A cash sender already implies a cash payout.
  const inCash = !toAccount && (fromAccount || !sender);
  if (lang === "fa") {
    if (sender) from = fromAccount ? `از حساب ${sender}` : `نقد از ${sender}`;
    if (recipient) to = toAccount ? `به حساب ${recipient}` : `به ${recipient}`;
    if (to && inCash) to += " به‌صورت نقدی";
  } else if (lang === "ps") {
    if (sender) from = fromAccount ? `د ${sender} له حسابه` : `له ${sender} څخه`;
    if (from && !fromAccount && (toAccount || !recipient)) from += " په نغدو";
    if (recipient) to = toAccount ? `د ${recipient} حساب ته` : `${recipient} ته په نغدو`;
  } else {
    if (sender) from = fromAccount ? `From ${sender}’s account` : `Cash from ${sender}`;
    if (recipient) to = `${from ? "to" : "To"} ${recipient}${toAccount ? "’s account" : ""}`;
    if (to && inCash) to += " in cash";
  }
  return [from, to].filter(Boolean).join(" ");
}
