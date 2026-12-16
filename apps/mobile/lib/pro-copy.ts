import { getLocale } from "./i18n";

export function proCopy() {
  const locale = getLocale();
  const tr = (en: string, fa: string, ps: string) =>
    locale === "fa" ? fa : locale === "ps" ? ps : en;
  return {
    title: tr("Kaata Pro", "کاتا پرو", "کاتا پرو"),
    hint: tr(
      "Photos, voice notes and no ads",
      "عکس، پیام صوتی و بدون تبلیغات",
      "انځورونه، غږیز یادښتونه او بې اعلانونو",
    ),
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
    ads: tr(
      "Use Kaata without ads",
      "استفاده از کاتا بدون تبلیغات",
      "کاتا له اعلانونو پرته وکاروئ",
    ),
    badge: tr(
      "A gold Pro badge and priority in similar search results",
      "نشان طلایی پرو و اولویت در نتایج مشابه جستجو",
      "د پرو طلایي نښه او په ورته لټون پایلو کې لومړیتوب",
    ),
    privacyNote: tr(
      "Your Pro badge is visible to people who can find your profile.",
      "کسانی که پروفایل‌تان را می‌یابند، نشان پرو را می‌بینند.",
      "هغه کسان چې ستاسو پروفایل موندلی شي د پرو نښه هم ویني.",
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
