import type { Lang } from "../lib/i18n";

// Words the public pages share. Each page keeps its own text beside it.
const en = {
  currency: "AFN",
  play: "Play the example",
  pause: "Pause the example",
  download: "Download for free",
  start: "Start for free",
  hawala: "Open the journal for free",
  ask: "Ask us on WhatsApp",
  questions: "Common questions",
  prices: "See prices",
};
const fa: typeof en = {
  currency: "افغانی",
  play: "پخش نمونه",
  pause: "توقف نمونه",
  download: "دانلود رایگان",
  start: "رایگان شروع کنید",
  hawala: "دفتر حواله را رایگان باز کنید",
  ask: "در واتساپ بپرسید",
  questions: "پرسش‌های معمول",
  prices: "قیمت‌ها را ببینید",
};
const ps: typeof en = {
  currency: "افغانۍ",
  play: "بېلګه وچلوئ",
  pause: "بېلګه ودروئ",
  download: "وړیا ښکته کړئ",
  start: "وړیا پیل وکړئ",
  hawala: "د حوالو دفتر وړیا پرانیزئ",
  ask: "په واټساپ کې وپوښتئ",
  questions: "عامې پوښتنې",
  prices: "بیې وګورئ",
};
export const siteCopy: Record<Lang, typeof en> = { en, fa, ps };
