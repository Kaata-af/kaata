import { getLocale } from "./i18n";

export function proCopy() {
  const locale = getLocale();
  const tr = (en: string, fa: string, ps: string) =>
    locale === "fa" ? fa : locale === "ps" ? ps : en;
  return {
    title: tr("Kaata Pro", "کاتا پرو", "کاتا پرو"),
    hint: tr("Photos and voice notes", "عکس و پیام صوتی", "انځورونه او غږیز یادښتونه"),
    manage: tr("Manage your membership", "مدیریت اشتراک", "خپل ګډون اداره کړئ"),
    attach: tr("Photos & voice notes · Pro", "عکس و پیام صوتی · پرو", "انځور او غږیز یادښت · پرو"),
    active: tr("Active until", "فعال تا", "تر دې نېټې فعال دی"),
    same: tr(
      "One membership across your devices",
      "یک اشتراک برای تمام دستگاه‌های‌تان",
      "ستاسو د ټولو وسیلو لپاره یو ګډون",
    ),
    media: tr(
      "Attach photos and voice notes to tallies",
      "به حساب‌ها عکس و پیام صوتی اضافه کنید",
      "حسابونو ته انځورونه او غږیز یادښتونه ورزیات کړئ",
    ),
    viewing: tr(
      "Anyone with access to a tally can open its attachments for free.",
      "اگر به یک ثبت دسترسی دارید، برای باز کردن پیوست‌های آن به اشتراک پرو نیاز ندارید.",
      "که ثبت لیدلی شئ، د شته ضمیمو د پرانیستلو لپاره د پرو ګډون ته اړتیا نشته.",
    ),
    signIn: tr(
      "Sign in to use Kaata Pro",
      "برای استفاده از کاتا پرو وارد شوید",
      "د کاتا پرو لپاره ننوځئ",
    ),
    month: tr("Monthly", "ماهانه", "میاشتنی"),
    year: tr("Yearly", "سالانه", "کلنی"),
    renew: tr(
      "Renews automatically at the selected price until you cancel in your store settings.",
      "اشتراک با قیمت انتخاب‌شده خودکار تمدید می‌شود تا آن را در تنظیمات فروشگاه لغو کنید.",
      "ګډون په ټاکل شوې بیه په اوتومات ډول نوی کېږي، تر څو یې د پلورنځي په تنظیماتو کې لغوه کړئ.",
    ),
    manual: tr(
      "Prepaid. No automatic renewal.",
      "پیش‌پرداخت، بدون تمدید خودکار.",
      "مخکې تادیه، بې له اتومات نوي کېدو.",
    ),
    pay: tr("Pay with HesabPay", "پرداخت با حساب‌پی", "په حساب‌پی تادیه کړئ"),
    buy: tr("Subscribe", "اشتراک بگیرید", "ګډون وکړئ"),
    restore: tr("Restore purchases", "بازیابی خریدها", "پېرودونه بېرته راوړئ"),
    refresh: tr("Check membership", "بررسی اشتراک", "ګډون وګورئ"),
    checking: tr("Checking membership…", "در حال بررسی اشتراک…", "ګډون کتل کېږي…"),
    checked: tr(
      "Your Pro membership is active.",
      "اشتراک پروی شما فعال است.",
      "ستاسو د پرو ګډون فعال دی.",
    ),
    free: tr(
      "This account is on the free plan.",
      "این حساب از طرح رایگان استفاده می‌کند.",
      "دا حساب وړیا پلان کاروي.",
    ),
    noBilling: tr(
      "You can’t subscribe in this version. If you already have Pro, check your membership with the account you used to subscribe.",
      "در این نسخه نمی‌توانید اشتراک بخرید. اگر پرو دارید، اشتراک را با همان حسابی که خرید کرده‌اید بررسی کنید.",
      "په دې نسخه کې ګډون نه شئ اخیستی. که پرو لرئ، خپل ګډون په هغه حساب وګورئ چې پېرود مو پرې کړی.",
    ),
    cancelled: tr("Purchase cancelled.", "خرید لغو شد.", "پېرود لغوه شو."),
    tryAgain: tr("Try again", "تلاش دوباره", "بیا هڅه وکړئ"),
    error: tr(
      "We couldn’t check your membership. Try again.",
      "اشتراک بررسی نشد. دوباره تلاش کنید.",
      "ګډون ونه کتل شو. بیا هڅه وکړئ.",
    ),
    unavailable: tr(
      "Purchases are unavailable on this device right now. Existing memberships still work.",
      "فعلاً خرید در این دستگاه در دسترس نیست. اشتراک‌های فعال معتبرند.",
      "اوس په دې وسیله پېرود نشته. فعال ګډونونه کار کوي.",
    ),
    pending: tr(
      "A payment is awaiting confirmation. Check its status before paying again.",
      "یک پرداخت منتظر تأیید است. پیش از پرداخت دوباره وضعیت آن را بررسی کنید.",
      "یوه تادیه تایید ته منتظره ده. د بیا تادیې مخکې یې حالت وګورئ.",
    ),
    confirm: tr(
      "I checked and wasn’t charged",
      "بررسی کردم، پولی کسر نشده است",
      "ومې کتل، پیسې نه دي کمې شوې",
    ),
    resume: tr("Continue payment", "ادامهٔ پرداخت", "تادیه روانه وساتئ"),
    none: tr(
      "No active purchase found for this account.",
      "خرید فعالی برای این حساب پیدا نشد.",
      "د دې حساب لپاره فعال پېرود ونه موندل شو.",
    ),
    retry: tr(
      "Payment wasn’t confirmed. Check your membership before trying again.",
      "پرداخت تأیید نشد. پیش از تلاش دوباره اشتراک را بررسی کنید.",
      "تادیه تایید نه شوه. د بیا هڅې مخکې ګډون وګورئ.",
    ),
    terms: tr("Terms of use", "شرایط استفاده", "د کارولو شرطونه"),
    privacy: tr("Privacy", "حریم خصوصی", "محرمیت"),
  };
}
