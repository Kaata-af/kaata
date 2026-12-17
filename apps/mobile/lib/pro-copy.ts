import { getLocale } from "./i18n";

export function proCopy() {
  const locale = getLocale();
  const tr = (en: string, fa: string, ps: string) =>
    locale === "fa" ? fa : locale === "ps" ? ps : en;
  return {
    title: tr("Kaata Gold", "کاتا گولد", "کاټه ګولډ"),
    hint: tr("Inventory, transfers and more", "موجودی، انتقال و امکانات بیشتر", "توکي، لېږد او نور"),
    manage: tr("Manage your membership", "مدیریت اشتراک", "خپل ګډون اداره کړئ"),
    attach: tr("Photos & voice notes · Gold", "عکس و پیام صوتی · گولد", "انځور او غږیز یادښت · ګولډ"),
    active: tr("Active until", "فعال تا", "تر دې نېټې فعال دی"),
    same: tr(
      "One membership across your devices",
      "یک اشتراک برای تمام دستگاه‌های‌تان",
      "ستاسو د ټولو وسیلو لپاره یو ګډون",
    ),
    metals: tr(
      "Keep gold and silver accounts",
      "حساب طلا و نقره را ثبت کنید",
      "د سرو او سپینو زرو حسابونه وساتئ",
    ),
    stock: tr("Track products and stock", "اجناس و موجودی را پیگیری کنید", "توکي او زېرمه وڅارئ"),
    transfer: tr(
      "Transfer balances between customers",
      "بیلانس را بین مشتریان انتقال دهید",
      "د پېرودونکو ترمنځ بیلانس ولېږدوئ",
    ),
    combined: tr(
      "See charts for all your Kaatas together",
      "نمودارهای همهٔ کاتاها را یکجا ببینید",
      "د ټولو کاټو چارټونه یوځای وګورئ",
    ),
    metalRequired: tr(
      "Gold and silver accounts require Kaata Gold.",
      "برای حساب طلا و نقره به کاتا گولد نیاز دارید.",
      "د سرو او سپینو زرو د حساب لپاره کاټه ګولډ ته اړتیا ده.",
    ),
    stockRequired: tr(
      "Changing stock requires Kaata Gold.",
      "برای تغییر موجودی به کاتا گولد نیاز دارید.",
      "د زېرمې د بدلون لپاره کاټه ګولډ ته اړتیا ده.",
    ),
    media: tr(
      "Attach photos and voice notes to tallies",
      "به حساب‌ها عکس و پیام صوتی اضافه کنید",
      "حسابونو ته انځورونه او غږیز یادښتونه ورزیات کړئ",
    ),
    viewing: tr(
      "The dashboard for each Kaata, income and expenses, and opening existing attachments are free. Your access depends on the owner’s permissions.",
      "داشبورد هر کاتا، دخل و خرچ و باز کردن پیوست‌های قبلی رایگان است. دسترسی شما به اجازهٔ مالک بستگی دارد.",
      "د هرې کاټې ډشبورډ، عاید او لګښت او د شته ضمیمو پرانیستل وړیا دي. ستاسو لاسرسی د مالک په اجازې پورې تړلی دی.",
    ),
    signIn: tr(
      "Sign in to use Kaata Gold",
      "برای استفاده از کاتا گولد وارد شوید",
      "د کاټه ګولډ لپاره ننوځئ",
    ),
    month: tr("Monthly", "ماهانه", "میاشتنی"),
    year: tr("Yearly", "سالانه", "کلنی"),
    extend: tr("Extend Gold membership", "تمدید اشتراک گولد", "د ګولډ ګډون وغځوئ"),
    manual: tr(
      "Prepaid. No automatic renewal.",
      "پیش‌پرداخت، بدون تمدید خودکار.",
      "مخکې تادیه، بې له اتومات نوي کېدو.",
    ),
    pay: tr("Pay with HesabPay", "پرداخت با حساب‌پی", "په حساب‌پی تادیه کړئ"),
    refresh: tr("Check membership", "بررسی اشتراک", "ګډون وګورئ"),
    checking: tr("Checking membership…", "در حال بررسی اشتراک…", "ګډون کتل کېږي…"),
    checked: tr(
      "Your Gold membership is active.",
      "اشتراک گولد شما فعال است.",
      "ستاسو د ګولډ ګډون فعال دی.",
    ),
    free: tr(
      "This account is on the free plan.",
      "این حساب از طرح رایگان استفاده می‌کند.",
      "دا حساب وړیا پلان کاروي.",
    ),
    noBilling: tr(
      "New subscriptions aren’t available here. Already have Gold? Sign in with the same Kaata account you use on the web.",
      "خرید اشتراک جدید در اینجا ممکن نیست. اگر گولد دارید، با همان حساب کاتای وب وارد شوید.",
      "دلته نوی ګډون نه شئ اخیستلی. که ګولډ لرئ، د وېب کاټه په هماغه حساب ننوځئ.",
    ),
    linkError: tr(
      "Couldn’t open this link. Please try again.",
      "پیوند باز نشد. دوباره تلاش کنید.",
      "لینک خلاص نه شو. بیا هڅه وکړئ.",
    ),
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
    retry: tr(
      "Payment wasn’t confirmed. Check your membership before trying again.",
      "پرداخت تأیید نشد. پیش از تلاش دوباره اشتراک را بررسی کنید.",
      "تادیه تایید نه شوه. د بیا هڅې مخکې ګډون وګورئ.",
    ),
    terms: tr("Terms of use", "شرایط استفاده", "د کارولو شرطونه"),
    privacy: tr("Privacy", "حریم خصوصی", "محرمیت"),
  };
}
