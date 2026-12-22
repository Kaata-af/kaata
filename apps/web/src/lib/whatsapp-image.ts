export type ImageChatResult =
  | { status: "copied"; href: string }
  | { status: "unavailable" | "failed" | "stale" | "busy" };

export function whatsappImageLink(phone: string | null, message: string): string | null {
  // A missing number uses the WhatsApp contact picker, which requires a message.
  if (phone === null ? !message.trim() : !/^[1-9]\d{7,14}$/.test(phone)) return null;
  try {
    const text = message ? "?text=" + encodeURIComponent(message) : "";
    return "https://wa.me/" + (phone ?? "") + text;
  } catch {
    return null;
  }
}

// A browser cannot cancel a clipboard write once started. Avoid racing an
// outstanding permission prompt when a different slip has just been opened.
let writing = false;

export async function copyImageToWhatsApp(
  file: File,
  phone: string | null,
  message: string,
  signal: AbortSignal,
  stillCurrent?: () => boolean,
): Promise<ImageChatResult> {
  if (signal.aborted || stillCurrent?.() === false) return { status: "stale" };
  const href = whatsappImageLink(phone, message);
  if (!href || file.type !== "image/png" || !file.size) return { status: "failed" };
  if (writing) return { status: "busy" };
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
  if (signal.aborted || stillCurrent?.() === false) return { status: "stale" };
  try {
    window.open(href, "_blank", "noopener,noreferrer");
  } catch {
    // The UI also provides the validated link. With noopener, window.open
    // can return null for both successful opens and blocked popups.
  }
  return { status: "copied", href };
}

export function downloadSlipImage(file: File) {
  const url = URL.createObjectURL(file);
  const a = document.createElement("a");
  a.href = url;
  a.download = file.name;
  document.body.append(a);
  a.click();
  a.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 30000);
}
