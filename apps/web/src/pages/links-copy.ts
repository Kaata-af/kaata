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

const fa: typeof en = {
  title: "همه‌چیز کاتا در یک جا",
  ask: "سلام، دربارۀ کاتا یک سوال دارم.",
  share: "شریک بسازید",
  copied: "کاپی شد",
  get: {
    title: "کاتا را بگیرید",
    android: ["کاتا برای اندروید", "در Google Play"],
    iphone: ["کاتا برای آیفون", "در App Store"],
    web: ["کاتا در وب", "در براوزرتان"],
  },
  help: {
    title: "طرز کارش را ببینید یا بپرسید",
    // The video is in Dari, so this line needs no word about it.
    guide: ["چطور از کاتا کار بگیریم؟", "ویدیوی راهنما در یوتیوب"],
    whatsapp: ["در واتساپ از ما بپرسید", "یک نفر جواب می‌دهد"],
  },
  follow: "کاتا را دنبال کنید",
};

const ps: typeof en = {
  title: "د کاټې هر څه په یوه ځای کې",
  ask: "سلام، د کاټې په اړه یوه پوښتنه لرم.",
  share: "شریک کړئ",
  copied: "کاپي شو",
  get: {
    title: "کاټه واخلئ",
    android: ["کاټه د انډرایډ لپاره", "په Google Play کې"],
    iphone: ["کاټه د آیفون لپاره", "په App Store کې"],
    web: ["کاټه په وېب کې", "ستاسو په براوزر کې"],
  },
  help: {
    title: "د کار طریقه یې وګورئ یا وپوښتئ",
    guide: ["کاټه څنګه وکاروو؟", "په یوټیوب کې په دري ژبه ویډیو"],
    whatsapp: ["په واټس‌اپ مو وپوښتئ", "یو کس ځواب درکوي"],
  },
  follow: "کاټه تعقیب کړئ",
};

export const linksCopy: Record<Lang, typeof en> = { en, fa, ps };
