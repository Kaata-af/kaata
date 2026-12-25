import { openWhatsApp, type WhatsAppDraft } from "./whatsapp";

export type ImageChatResult = {
  status: "copied" | "unavailable" | "failed" | "stale" | "busy";
};

export function whatsAppImageDraft(phone: string | null, text: string): WhatsAppDraft | null {
  // A missing number uses the WhatsApp contact picker, which requires a message.
  if (phone === null ? !text.trim() : !/^[1-9]\d{7,14}$/.test(phone)) return null;
  return { phone, text };
}

// A browser cannot cancel a clipboard write once started. Avoid racing an
// outstanding permission prompt when a different slip has just been opened.
let writing = false;

export async function copyImageToWhatsApp(
  file: File,
  draft: WhatsAppDraft | null,
  signal: AbortSignal,
  stillCurrent?: () => boolean,
  open: typeof openWhatsApp = openWhatsApp,
): Promise<ImageChatResult> {
  if (signal.aborted || stillCurrent?.() === false) return { status: "stale" };
  if (!draft || file.type !== "image/png" || !file.size) return { status: "failed" };
  if (writing) return { status: "busy" };
  writing = true;
  try {
    if (
      typeof navigator.clipboard?.write !== "function" ||
      typeof ClipboardItem === "undefined" ||
      ClipboardItem.supports?.("image/png") === false
    )
      return { status: "unavailable" };

    // Use the exact preview file during user activation. Moving to another app
    // before writing can cause browsers to reject the clipboard call.
    await navigator.clipboard.write([new ClipboardItem({ "image/png": file })]);
  } catch {
    return { status: "failed" };
  } finally {
    writing = false;
  }
  if (signal.aborted || stillCurrent?.() === false) return { status: "stale" };
  void open(draft, true);
  return { status: "copied" };
}

export function canShareImage(file: File) {
  try {
    return !!navigator.share && !!navigator.canShare?.({ files: [file] });
  } catch {
    return false;
  }
}

// The share menu can pass the picture and its message to WhatsApp together.
// Call it from the click handler with the already prepared file. Many browsers
// drop transient activation while a canvas or font is loading.
export async function shareSlipImage(
  file: File,
  text?: string,
): Promise<"shared" | "downloaded" | "cancelled"> {
  try {
    if (canShareImage(file)) {
      await navigator.share({ files: [file], ...(text ? { text } : {}) });
      return "shared";
    }
  } catch (err) {
    if (err instanceof Error && err.name === "AbortError") return "cancelled";
  }
  downloadSlipImage(file);
  return "downloaded";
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
