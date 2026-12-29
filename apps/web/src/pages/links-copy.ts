import type { Lang } from "../lib/i18n";

const en = {
  title: "Everything from Kaata in one place",
  ask: "Hello, I have a question about Kaata.",
  share: "Share",
  copied: "Copied",
  get: {
    title: "Get Kaata",
    android: ["Kaata for Android", "On Google Play"],
    iphone: ["Kaata for iPhone", "On the App Store"],
    web: ["Kaata on the web", "In your browser"],
  },
  help: {
    title: "See how it works, or ask",
    guide: ["How to use Kaata", "Video in Dari on YouTube"],
    whatsapp: ["Ask us on WhatsApp", "A person answers"],
  },
  follow: "Follow Kaata",
};

// These words wait for their translation.
const fa: typeof en = {
  title: "Everything from Kaata in one place",
  ask: "Hello, I have a question about Kaata.",
  share: "Share",
  copied: "Copied",
  get: {
    title: "Get Kaata",
    android: ["Kaata for Android", "On Google Play"],
    iphone: ["Kaata for iPhone", "On the App Store"],
    web: ["Kaata on the web", "In your browser"],
  },
  help: {
    title: "See how it works, or ask",
    // The video is in Dari, so this line needs no word about it.
    guide: ["How to use Kaata", "Video guide on YouTube"],
    whatsapp: ["Ask us on WhatsApp", "A person answers"],
  },
  follow: "Follow Kaata",
};

// These words wait for their translation.
const ps: typeof en = {
  title: "Everything from Kaata in one place",
  ask: "Hello, I have a question about Kaata.",
  share: "Share",
  copied: "Copied",
  get: {
    title: "Get Kaata",
    android: ["Kaata for Android", "On Google Play"],
    iphone: ["Kaata for iPhone", "On the App Store"],
    web: ["Kaata on the web", "In your browser"],
  },
  help: {
    title: "See how it works, or ask",
    guide: ["How to use Kaata", "Video in Dari on YouTube"],
    whatsapp: ["Ask us on WhatsApp", "A person answers"],
  },
  follow: "Follow Kaata",
};

export const linksCopy: Record<Lang, typeof en> = { en, fa, ps };
