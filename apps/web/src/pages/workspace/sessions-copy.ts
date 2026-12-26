import type { Lang } from "../../lib/i18n";
import type { WebDevice } from "../../lib/web-devices";
import { localDigits } from "../../lib/customer-dates";

const en = {
  title: "Active sessions",
  help: "Browsers and phones signed in to your account. Sign out any you don’t know.",
  current: "This device",
  activeNow: "Active now",
  lastActive: "Last active {time}",
  app: "Kaata app",
  signOut: "Sign out",
  others: "Sign out everywhere else",
  loading: "Loading your sessions…",
  failed: "We couldn’t load your sessions. Check your connection and try again.",
  offline: "Reconnect to see your sessions.",
  retry: "Try again",
  ask: "Sign out “{name}”?",
  askBrowser: "It needs to sign in again to open your kaatas.",
  askPhone:
    "Records already on this phone stay there. It stops syncing until someone signs in again.",
  askOthers: "Sign out everywhere else?",
  askOthersBody:
    "Every other browser and phone is signed out. Phones keep the records already on them, but stop syncing until you sign in again.",
  signedOut: "“{name}” is signed out.",
  othersSignedOut: "Every other device is signed out.",
  in: "{browser} on {system}",
  browser: "Web browser",
  browserIn: "Browser on {system}",
  browsers: "Other browsers ({n})",
  browsersHelp:
    "Older sign-ins that can’t be told apart. Each ends by itself 30 days after its last use.",
  android: "Android phone",
  ios: "iPhone or iPad",
  unknown: "Unknown device",
  now: "just now",
  minutes: ["1 minute ago", "{n} minutes ago"],
  hours: ["1 hour ago", "{n} hours ago"],
  days: ["yesterday", "{n} days ago"],
  on: "on {date}",
};

export const sessionsCopy: Record<Lang, typeof en> = {
  en,
  fa: {
    title: "دستگاه‌های فعال",
    help: "مرورگرها و تلفون‌هایی که به حساب شما وارد شده‌اند. هر کدام را که نمی‌شناسید، از حساب خارج کنید.",
    current: "این دستگاه",
    activeNow: "همین حالا فعال",
    lastActive: "آخرین فعالیت {time}",
    app: "اپ کاتا",
    signOut: "خروج",
    others: "خروج از همهٔ دستگاه‌های دیگر",
    loading: "دستگاه‌های شما باز می‌شود…",
    failed: "فهرست دستگاه‌ها باز نشد. اتصال انترنت را بررسی کرده و دوباره کوشش کنید.",
    offline: "برای دیدن دستگاه‌ها دوباره به انترنت وصل شوید.",
    retry: "کوشش دوباره",
    ask: "«{name}» از حساب شما خارج شود؟",
    askBrowser: "برای باز کردن کاتاهای شما باید دوباره وارد حساب شود.",
    askPhone:
      "ثبت‌هایی که در این تلفون است همان‌جا می‌ماند، ولی تا کسی دوباره وارد حساب نشود همگام نمی‌شود.",
    askOthers: "همهٔ دستگاه‌های دیگر خارج شوند؟",
    askOthersBody:
      "همهٔ مرورگرها و تلفون‌های دیگر از حساب خارج می‌شوند. ثبت‌هایی که در تلفون‌هاست همان‌جا می‌ماند، ولی تا دوباره وارد حساب نشوید همگام نمی‌شود.",
    signedOut: "«{name}» از حساب شما خارج شد.",
    othersSignedOut: "همهٔ دستگاه‌های دیگر از حساب شما خارج شدند.",
    in: "{browser} در {system}",
    browser: "مرورگر وب",
    browserIn: "مرورگر در {system}",
    browsers: "مرورگرهای دیگر ({n})",
    browsersHelp:
      "ورودهای قدیمی که از هم جدا نمی‌شوند. هر کدام ۳۰ روز پس از آخرین استفاده خودش تمام می‌شود.",
    android: "تلفون اندروید",
    ios: "آیفون یا آیپد",
    unknown: "دستگاه ناشناس",
    now: "همین حالا",
    minutes: ["۱ دقیقه پیش", "{n} دقیقه پیش"],
    hours: ["۱ ساعت پیش", "{n} ساعت پیش"],
    days: ["دیروز", "{n} روز پیش"],
    on: "در {date}",
  },
  ps: {
    title: "فعالې وسیلې",
    help: "هغه براوزرونه او موبایلونه چې ستاسو حساب ته ننوتلي دي. کومه وسیله چې نه پېژنئ، له حسابه یې وباسئ.",
    current: "دا وسیله",
    activeNow: "همدا اوس فعاله",
    lastActive: "وروستی فعالیت {time}",
    app: "د کاټې اپ",
    signOut: "وتل",
    others: "له نورو ټولو وسیلو وتل",
    loading: "ستاسو وسیلې پرانیستل کېږي…",
    failed: "د وسیلو لېست پرانیستل نه شو. انټرنېټ وګورئ او بیا هڅه وکړئ.",
    offline: "د وسیلو د لیدلو لپاره بیا انټرنېټ سره وصل شئ.",
    retry: "بیا هڅه وکړئ",
    ask: "«{name}» له حسابه وباسئ؟",
    askBrowser: "ستاسو د کاټو د پرانیستلو لپاره باید بیا حساب ته ننوځي.",
    askPhone:
      "کوم ثبتونه چې په دې موبایل کې دي هلته پاتې کېږي، خو تر هغو نه همغږي کېږي چې څوک بیا حساب ته ننوځي.",
    askOthers: "له نورو ټولو وسیلو ووځئ؟",
    askOthersBody:
      "نور ټول براوزرونه او موبایلونه له حسابه وځي. کوم ثبتونه چې په موبایلونو کې دي هلته پاتې کېږي، خو تر بیا ننوتلو پورې نه همغږي کېږي.",
    signedOut: "«{name}» له حسابه ووتله.",
    othersSignedOut: "نورې ټولې وسیلې له حسابه ووتلې.",
    in: "{browser} په {system} کې",
    browser: "وېب براوزر",
    browserIn: "براوزر په {system} کې",
    browsers: "نور براوزرونه ({n})",
    browsersHelp:
      "زاړه ننوتل چې یو له بله نه بېلېږي. هر یو له وروستي کارېدو ۳۰ ورځې وروسته پخپله پای ته رسېږي.",
    android: "انډرایډ موبایل",
    ios: "آیفون یا آیپېډ",
    unknown: "ناپېژندل شوې وسیله",
    now: "همدا اوس",
    minutes: ["۱ دقیقه مخکې", "{n} دقیقې مخکې"],
    hours: ["۱ ساعت مخکې", "{n} ساعته مخکې"],
    days: ["پرون", "{n} ورځې مخکې"],
    on: "په {date}",
  },
};

export const providerNames: Record<
  Lang,
  Record<Exclude<WebDevice["provider"], "unknown">, string>
> = {
  en: { google: "Google", apple: "Apple", email: "Email" },
  fa: { google: "گوگل", apple: "اپل", email: "ایمیل" },
  ps: { google: "ګوګل", apple: "اپل", email: "برېښنالیک" },
};

// The words the server chooses from (internal/auth/browser_label.go). In Dari
// and Pashto they use the same letters as the text around them, so a line
// never turns its direction halfway.
const names: Record<string, [en: string, fa: string, ps: string]> = {
  chrome: ["Chrome", "کروم", "کروم"],
  safari: ["Safari", "سفاری", "سفاري"],
  firefox: ["Firefox", "فایرفاکس", "فایرفاکس"],
  edge: ["Edge", "ایج", "اېج"],
  opera: ["Opera", "اوپرا", "اوپرا"],
  samsung: ["Samsung Internet", "مرورگر سامسونگ", "د سامسنګ براوزر"],
  mi: ["Mi Browser", "مرورگر شیائومی", "د شیاومي براوزر"],
  uc: ["UC Browser", "مرورگر یوسی", "یو سي براوزر"],
  yandex: ["Yandex", "یاندکس", "یانډکس"],
  vivaldi: ["Vivaldi", "ویوالدی", "ویوالډي"],
  duckduckgo: ["DuckDuckGo", "داک‌داک‌گو", "ډک‌ډک‌ګو"],
  instagram: ["Instagram", "انستاگرام", "انسټاګرام"],
  messenger: ["Messenger", "مسنجر", "مسنجر"],
  facebook: ["Facebook", "فیسبوک", "فېسبوک"],
  tiktok: ["TikTok", "تیک‌تاک", "ټيک‌ټاک"],
  telegram: ["Telegram", "تلگرام", "ټیلیګرام"],
  windows: ["Windows", "ویندوز", "وینډوز"],
  mac: ["Mac", "مک", "مک"],
  linux: ["Linux", "لینوکس", "لینکس"],
  chromeos: ["Chromebook", "کروم‌بوک", "کروم‌بوک"],
  android: ["Android", "اندروید", "انډرایډ"],
  iphone: ["iPhone", "آیفون", "آیفون"],
  ipad: ["iPad", "آیپد", "آیپېډ"],
};

function named(word: string | undefined, lang: Lang): string | undefined {
  const found = word === undefined ? undefined : names[word.toLowerCase()];
  return found?.[lang === "en" ? 0 : lang === "fa" ? 1 : 2];
}

/** What to call a row of the list. */
export function deviceName(device: WebDevice, lang: Lang): string {
  const c = sessionsCopy[lang];
  if (device.platform === "web") {
    const browser = named(device.browser, lang);
    const system = named(device.system, lang);
    if (browser)
      return system
        ? c.in.replace("{browser}", () => browser).replace("{system}", () => system)
        : browser;
    if (system) return c.browserIn.replace("{system}", () => system);
    return device.sessions > 1 && !device.current
      ? c.browsers.replace("{n}", localDigits(device.sessions, lang))
      : c.browser;
  }
  return device.platform === "unknown"
    ? c.unknown
    : (named(device.model, lang) ?? device.model ?? c[device.platform]);
}
