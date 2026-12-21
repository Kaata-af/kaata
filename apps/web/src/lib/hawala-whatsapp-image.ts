import {
  hawalaChatLink,
  hawalaWhatsAppPhone,
  type HawalaInput,
  type HawalaWhatsAppTarget,
} from "./mobile-domain";

export type ImageChatTarget = Exclude<HawalaWhatsAppTarget, "choose">;
export type ImageChatResult =
  | { status: "copied"; href: string }
  | { status: "unavailable" | "failed" | "stale" | "busy" };

// A browser cannot cancel a clipboard write once started. Avoid racing an
// outstanding permission prompt when a different slip has just been opened.
let writing = false;

export async function copyHawalaImageToChat(
  row: HawalaInput & { cancelled?: boolean },
  file: File,
  target: ImageChatTarget,
  signal: AbortSignal,
): Promise<ImageChatResult> {
  if (signal.aborted || row.cancelled) return { status: "stale" };
  if (
    (target !== "recipient" && target !== "sender") ||
    !hawalaWhatsAppPhone(row[target].phone) ||
    file.type !== "image/png" ||
    !file.size
  )
    return { status: "failed" };
  if (writing) return { status: "busy" };
  const href = hawalaChatLink(row, target);
  writing = true;
  try {
    if (
      typeof navigator.clipboard?.write !== "function" ||
      typeof ClipboardItem === "undefined" ||
      ClipboardItem.supports?.("image/png") === false
    )
      return { status: "unavailable" };

    // Use the exact preview file during user activation. Moving focus to a
    // new tab before writing can cause browsers to reject the clipboard call.
    await navigator.clipboard.write([new ClipboardItem({ "image/png": file })]);
  } catch {
    return { status: "failed" };
  } finally {
    writing = false;
  }
  if (signal.aborted || row.cancelled || hawalaChatLink(row, target) !== href)
    return { status: "stale" };
  try {
    window.open(href, "_blank", "noopener,noreferrer");
  } catch {
    // The UI also provides the validated link. With noopener, window.open
    // can return null for both successful opens and blocked popups.
  }
  return { status: "copied", href };
}
