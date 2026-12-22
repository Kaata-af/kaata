import { hawalaWhatsAppPhone, type HawalaInput, type HawalaWhatsAppTarget } from "./mobile-domain";
import { copyImageToWhatsApp, type ImageChatResult } from "./whatsapp-image";

export type { ImageChatResult };
export type ImageChatTarget = Exclude<HawalaWhatsAppTarget, "choose">;

export async function copyHawalaImageToChat(
  row: HawalaInput & { cancelled?: boolean },
  file: File,
  target: ImageChatTarget,
  signal: AbortSignal,
): Promise<ImageChatResult> {
  if (signal.aborted || row.cancelled) return { status: "stale" };
  if (target !== "recipient" && target !== "sender") return { status: "failed" };
  const phone = hawalaWhatsAppPhone(row[target].phone);
  if (!phone) return { status: "failed" };
  return copyImageToWhatsApp(
    file,
    phone,
    "",
    signal,
    () => !row.cancelled && hawalaWhatsAppPhone(row[target].phone) === phone,
  );
}
