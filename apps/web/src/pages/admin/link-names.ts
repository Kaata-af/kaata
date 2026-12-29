// Names that the Links page and the landing report share.
export const CHANNELS = {
  facebook_ads: "Facebook ad",
  facebook: "Facebook",
  instagram: "Instagram",
  tiktok: "TikTok",
  youtube: "YouTube",
  telegram: "Telegram",
  whatsapp: "WhatsApp",
  sms: "SMS",
  flyer: "Flyer",
  person: "Person",
  bill: "Bill",
  other: "Other",
} as const;
export type Channel = keyof typeof CHANNELS;
export const channelName = (id: string) => CHANNELS[id as Channel] ?? "Other";

const regions = new Intl.DisplayNames("en", { type: "region" });
export function countryName(code: string) {
  try {
    return /^[A-Z]{2}$/.test(code) ? (regions.of(code) ?? code) : code || "Unknown";
  } catch {
    return code;
  }
}
