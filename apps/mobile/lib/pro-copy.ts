import { getLocale } from "./i18n";

export function proCopy() {
  const locale = getLocale();
  const tr = (en: string, fa: string, ps: string) =>
    locale === "fa" ? fa : locale === "ps" ? ps : en;
  return {
    title: tr("Kaata Gold", "کاتا گولد", "کاټه ګولډ"),
    gold: tr("Gold", "گولد", "ګولډ"),
    hint: tr("View Gold plans and access", "طرح‌ها و وضعیت گولد", "د ګولډ پلانونه او حالت وګورئ"),
    manage: tr("Manage your membership", "مدیریت اشتراک", "خپل ګډون اداره کړئ"),
    attach: tr(
      "Photos, PDF & voice notes",
      "عکس، PDF و پیام صوتی",
      "انځورونه، PDF او غږیز یادښتونه",
    ),
    active: tr("Active until", "فعال تا", "تر دې نېټې فعال دی"),
    freePlan: tr("Free plan", "طرح رایگان", "وړیا پلان"),
    activePlan: tr("Gold active", "گولد فعال است", "ګولډ فعال دی"),
    included: tr("Included with Gold", "امکانات گولد", "د ګولډ اسانتیاوې"),
    complimentary: tr(
      "You have complimentary Gold. No payment is needed.",
      "گولد برای شما رایگان فعال شده است. نیازی به پرداخت نیست.",
      "ګولډ درته وړیا فعال شوی دی. پیسو ورکولو ته اړتیا نشته.",
    ),
    account: tr("Signed in as", "حساب فعلی", "اوسنی حساب"),
    checkAccount: tr(
      "Already have Gold? Check that this is the account you used, then refresh.",
      "اگر گولد دارید، مطمئن شوید با همان حساب وارد شده‌اید و وضعیت را تازه کنید.",
      "که ګولډ لرئ، ډاډ ترلاسه کړئ چې په هماغه حساب ننوتلي یاست، بیا حالت تازه کړئ.",
    ),
    comparison: tr(
      "Track customer balances and expenses for free. Gold adds stock tracking, attachments, precious metal accounts and combined charts.",
      "حساب مشتری‌ها و دخل و خرچ رایگان است. گولد مدیریت موجودی، پیوست‌ها، حساب طلا و نقره و نمودارهای یکجا را اضافه می‌کند.",
      "د پېرودونکو حسابونه، عاید او لګښتونه وړیا دي. ګولډ د توکو د زېرمې مدیریت، ضمیمې، د سرو او سپینو زرو حسابونه او ګډ چارټونه هم لري.",
    ),
    same: tr(
      "Gold follows your account across devices. Each Kaata owner controls team access.",
      "گولد در همهٔ دستگاه‌ها به حساب شما وصل است. مالک هر کاتا دسترسی اعضا را تعیین می‌کند.",
      "ګولډ په ټولو وسیلو کې ستاسو له حساب سره تړلی دی. د هرې کاټې مالک د غړو لاسرسی ټاکي.",
    ),
    metals: tr(
      "Keep gold and silver accounts",
      "حساب طلا و نقره را ثبت کنید",
      "د سرو او سپینو زرو حسابونه وساتئ",
    ),
    stock: tr(
      "Add products, update stock, and record purchases and sales",
      "جنس اضافه کنید، موجودی را تغییر دهید و خرید و فروش را ثبت کنید",
      "توکي زیات کړئ، زېرمه تازه کړئ او پېر او پلور ثبت کړئ",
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
      "Attach photos, PDFs and voice notes to tallies and bills",
      "به حساب‌ها و بل‌ها عکس، PDF و پیام صوتی اضافه کنید",
      "حسابونو او بېلونو ته انځورونه، PDF او غږیز یادښتونه ورزیات کړئ",
    ),
    noAdBanner: tr(
      "No ad banner on Home",
      "بدون بنر تبلیغاتی در صفحهٔ اصلی",
      "په اصلي پاڼه کې د اعلان بنر نه ښکاري",
    ),
    viewing: tr(
      "Customer search, each Kaata’s dashboard, income and expenses, and viewing saved stock and attachments are free with the right Kaata access.",
      "جستجوی مشتریان، داشبورد هر کاتا، دخل و خرچ و دیدن موجودی و پیوست‌های قبلی با دسترسی لازم در همان کاتا رایگان است.",
      "د پېرودونکو لټون، د هرې کاټې ډشبورډ، عاید، لګښت او د شته زېرمو او ضمیمو کتل د لازم لاسرسي سره وړیا دي.",
    ),
    signIn: tr(
      "Sign in to use Kaata Gold",
      "برای استفاده از کاتا گولد وارد شوید",
      "د کاټه ګولډ لپاره ننوځئ",
    ),
    month: tr("1 month", "۱ ماه", "۱ میاشت"),
    year: tr("12 months", "۱۲ ماه", "۱۲ میاشتې"),
    price: (minor: number) => {
      const amount = new Intl.NumberFormat(locale === "en" ? "en-US" : locale + "-AF", {
        maximumFractionDigits: 2,
        numberingSystem: locale === "en" ? "latn" : "arabext",
      }).format(minor / 100);
      return amount + tr(" AFN", " افغانی", " افغانۍ");
    },
    checkout: tr("Get Kaata Gold", "خرید کاتا گولد", "کاټه ګولډ واخلئ"),
    renew: tr("Renew Kaata Gold", "تمدید کاتا گولد", "کاټه ګولډ نوی کړئ"),
    upgradeMessage: tr(
      "Hi, I’d like to get Kaata Gold. Can you help?",
      "سلام، می‌خواهم کاتا گولد بخرم. لطفاً راهنمایی کنید.",
      "سلام، غواړم کاټه ګولډ واخلم. مرسته کولی شئ؟",
    ),
    renewMessage: tr(
      "Hi, I’d like to renew Kaata Gold. Can you help?",
      "سلام، می‌خواهم کاتا گولد را تمدید کنم. لطفاً راهنمایی کنید.",
      "سلام، غواړم کاټه ګولډ نوی کړم. مرسته کولی شئ؟",
    ),
    reviewCheckout: tr("Review payment", "بررسی پرداخت", "تادیه وګورئ"),
    openOnWeb: tr("Open Gold checkout", "بازکردن صفحهٔ پرداخت گولد", "د ګولډ د تادیې پاڼه پرانیزئ"),
    webSignInHint: tr(
      "Before paying, sign in on the website with this Kaata account.",
      "پیش از پرداخت، در وب‌سایت با همین حساب کاتا وارد شوید.",
      "له تادیې مخکې په وېب‌پاڼه کې په همدې کاټه حساب ننوځئ.",
    ),
    refresh: tr("Refresh Gold status", "تازه‌کردن وضعیت گولد", "د ګولډ حالت تازه کړئ"),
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
    checkoutUnavailable: tr(
      "Gold checkout is unavailable from this app.",
      "پرداخت گولد از این برنامه در دسترس نیست.",
      "په دې اپ کې د ګولډ د تادیې پاڼه نشته.",
    ),
    checkoutUnknown: tr(
      "Couldn’t check if Gold checkout is available. Check your connection and try again.",
      "دسترسی به پرداخت گولد بررسی نشد. اینترنت را بررسی و دوباره تلاش کنید.",
      "د ګولډ د تادیې شتون ونه کتل شو. انټرنېټ وګورئ او بیا هڅه وکړئ.",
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
    pending: tr(
      "A previous payment is awaiting confirmation. Get help before paying again.",
      "پرداخت قبلی هنوز در انتظار تأیید است. پیش از پرداخت دوباره کمک بگیرید.",
      "پخوانۍ تادیه لا تایید شوې نه ده. له بیا تادیې مخکې مرسته وغواړئ.",
    ),
    expired: tr(
      "The time to complete your previous payment has passed. If you were charged or aren’t sure, get help before paying again.",
      "مهلت پرداخت قبلی تمام شده است. اگر پول کسر شده یا مطمئن نیستید، پیش از پرداخت دوباره کمک بگیرید.",
      "د پخوانۍ تادیې وخت تېر شوی. که پیسې درڅخه ګرځېدلې وي یا ډاډه نه یاست، له بیا تادیې مخکې مرسته وغواړئ.",
    ),
    pendingCheck: tr(
      "We couldn’t confirm your previous payment. If you paid or aren’t sure, get help before trying again.",
      "پرداخت قبلی بررسی نشد. اگر پول پرداخته‌اید یا مطمئن نیستید، پیش از تلاش دوباره کمک بگیرید.",
      "پخوانۍ تادیه مو تایید نه شوه. که پیسې مو ورکړې وي یا ډاډه نه یاست، له بیا هڅې مخکې مرسته وغواړئ.",
    ),
    purchasePending: tr(
      "A previous purchase is being checked. Refresh in a few minutes before trying another payment.",
      "خرید قبلی در حال بررسی است. پیش از پرداخت دوباره، چند دقیقه بعد وضعیت را تازه کنید.",
      "پخوانی پېرود کتل کېږي. له بلې تادیې مخکې څو دقیقې وروسته حالت تازه کړئ.",
    ),
    previous: tr("Previous payment", "پرداخت قبلی", "پخوانۍ تادیه"),
    paymentHelp: tr("Get payment help", "راهنمایی برای پرداخت", "د تادیې مرسته وغواړئ"),
    paymentHelpMessage: tr(
      "Hi, Kaata couldn’t confirm my previous Gold payment. Can you check what happened?",
      "سلام، کاتا نتوانست پرداخت گولد را تأیید کند. می‌توانید بررسی کنید چه شده؟",
      "سلام، کاټې د ګولډ تادیه تایید نه کړه. کتلای شئ چې څه شوي؟",
    ),
    purchaseHelpMessage: tr(
      "Hi, my previous Gold purchase is still being checked. Can you look it up?",
      "سلام، خرید قبلی گولد هنوز در حال بررسی است. لطفاً آن را بررسی کنید.",
      "سلام، زما پخوانی ګولډ پېرود لا هم کتل کېږي. و یې ګورئ؟",
    ),
    expiredHelpMessage: tr(
      "Hi, the time to complete my previous Gold payment has passed. Can you check whether I was charged?",
      "سلام، مهلت پرداخت قبلی گولد تمام شده. می‌توانید بررسی کنید که از حسابم پول کسر شده یا نه؟",
      "سلام، د ګولډ د پخوانۍ تادیې وخت تېر شوی. کتلای شئ چې له حسابه مې پیسې ګرځېدلې که نه؟",
    ),
    pendingHelpMessage: tr(
      "Hi, my previous Gold payment is still awaiting confirmation. Can you check whether it went through?",
      "سلام، پرداخت قبلی گولد هنوز در انتظار تأیید است. می‌توانید بررسی کنید که پرداخت انجام شده یا نه؟",
      "سلام، د ګولډ پخوانۍ تادیه لا تایید شوې نه ده. کتلای شئ چې تادیه شوې که نه؟",
    ),
    availabilityHelp: tr("Ask about availability", "پرسش دربارهٔ دسترسی", "د شتون پوښتنه وکړئ"),
    statusHelp: tr(
      "Get help with this error",
      "راهنمایی برای این خطا",
      "د دې ستونزې لپاره مرسته وغواړئ",
    ),
    statusHelpMessage: tr(
      "Hi, the Kaata Gold screen couldn’t load my current plan. How can I fix this?",
      "سلام، صفحهٔ کاتا گولد نتوانست وضعیت اشتراکم را نشان بدهد. چطور این مشکل را حل کنم؟",
      "سلام، د کاټه ګولډ پاڼه زما د ګډون حالت نه شي ښودلی. دا ستونزه څنګه حل کړم؟",
    ),
    availabilityMessage: tr(
      "Hi, I can’t open Gold checkout from Kaata. Can you help?",
      "سلام، صفحهٔ پرداخت گولد از کاتا باز نمی‌شود. لطفاً راهنمایی کنید.",
      "سلام، د ګولډ د تادیې پاڼه له کاټې نه پرانیستل کېږي. مرسته کولی شئ؟",
    ),
    terms: tr("Terms of use", "شرایط استفاده", "د کارولو شرطونه"),
    privacy: tr("Privacy", "حریم خصوصی", "محرمیت"),
  };
}
