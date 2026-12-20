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
    choose: tr("Choose a plan", "یک طرح انتخاب کنید", "یو پلان وټاکئ"),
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
    buyWhatsApp: tr("Buy Gold on WhatsApp", "خرید گولد در واتساپ", "په واټس‌اپ کې ګولډ واخلئ"),
    renewWhatsApp: tr(
      "Renew Gold on WhatsApp",
      "تمدید گولد در واتساپ",
      "په واټس‌اپ کې ګولډ نوی کړئ",
    ),
    salesMessage: tr(
      "Hello! I’d like to buy Kaata Gold. Can you help me get started?",
      "سلام! می‌خواهم کاتا گولد بخرم. می‌توانید راهنمایی‌ام کنید؟",
      "سلام! غواړم کاټه ګولډ واخلم. مرسته راسره کولای شئ؟",
    ),
    salesUnavailable: tr(
      "Couldn’t open Gold sales on WhatsApp. Try again.",
      "گفتگو با فروش گولد در واتساپ باز نشد. دوباره تلاش کنید.",
      "په واټس‌اپ کې د ګولډ پلور خبرې خلاصې نه شوې. بیا هڅه وکړئ.",
    ),
    payOnline: tr("Pay online with HesabPay", "پرداخت آنلاین با حساب‌پی", "په حساب‌پی آنلاین تادیه وکړئ"),
    manual: tr(
      "Pay once through HesabPay. Gold activates here after your payment is confirmed. No automatic renewal.",
      "یک‌بار از طریق حساب‌پی پرداخت کنید. پس از تأیید پرداخت، گولد همین‌جا فعال می‌شود. تمدید خودکار ندارد.",
      "د حساب‌پی له لارې یو ځل پیسې ورکړئ. د تادیې له تایید وروسته ګولډ دلته فعالېږي. ګډون په خپله نه نوي کېږي.",
    ),
    pay: tr("Continue to HesabPay", "ادامه با حساب‌پی", "حساب‌پی ته لاړ شئ"),
    openOnWeb: tr("Continue on the web", "ادامه در وب", "په وېب کې دوام ورکړئ"),
    browserOpened: tr(
      "Continue in your browser. Return here to check your Gold status.",
      "در مرورگر ادامه دهید. برای بررسی وضعیت گولد به این صفحه برگردید.",
      "په براوزر کې دوام ورکړئ. د ګولډ حالت کتلو لپاره دې پاڼې ته بیا راشئ.",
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
    appleUnavailable: tr(
      "Buying Gold in the app isn’t available for your App Store region.",
      "خرید گولد در برنامه برای منطقهٔ حساب اپ استور شما در دسترس نیست.",
      "ستاسو د اپ سټور د سیمې لپاره په اپ کې د ګولډ پېرود نشته.",
    ),
    playUnavailable: tr(
      "Buying Gold in the app isn’t available for your Google Play region.",
      "خرید گولد در برنامه برای منطقهٔ حساب گوگل پلی شما در دسترس نیست.",
      "ستاسو د ګوګل پلی د سیمې لپاره په اپ کې د ګولډ پېرود نشته.",
    ),
    storeUnknown: tr(
      "We couldn’t check purchase availability. Check your connection and store sign-in, then refresh.",
      "امکان خرید بررسی نشد. اتصال اینترنت و ورود به حساب فروشگاه را بررسی کنید و دوباره تلاش کنید.",
      "د پېرود امکانات ونه کتل شول. انټرنېټ او د پلورنځي حساب وګورئ، بیا حالت تازه کړئ.",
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
      "This checkout is still open. If you’ve already paid, get help before paying again.",
      "این پرداخت هنوز باز است. اگر قبلاً پرداخت کرده‌اید، پیش از پرداخت دوباره کمک بگیرید.",
      "دا تادیه لا خلاصه ده. که مخکې مو پیسې ورکړې وي، له بیا تادیې مخکې مرسته وغواړئ.",
    ),
    expired: tr(
      "Your previous payment link expired. If you were charged or aren’t sure, get help before paying again.",
      "مهلت لینک پرداخت قبلی تمام شده است. اگر پول کسر شده یا مطمئن نیستید، پیش از پرداخت دوباره کمک بگیرید.",
      "د پخوانۍ تادیې د لینک وخت تېر شوی. که پیسې درڅخه ګرځېدلې وي یا ډاډه نه یاست، له بیا تادیې مخکې مرسته وغواړئ.",
    ),
    pendingCheck: tr(
      "We couldn’t confirm your earlier checkout. If you paid or aren’t sure, get help before trying again.",
      "پرداخت قبلی بررسی نشد. اگر پول پرداخته‌اید یا مطمئن نیستید، پیش از تلاش دوباره کمک بگیرید.",
      "پخوانۍ تادیه مو تایید نه شوه. که پیسې مو ورکړې وي یا ډاډه نه یاست، له بیا هڅې مخکې مرسته وغواړئ.",
    ),
    storePending: tr(
      "A store purchase is being checked. Refresh in a few minutes before trying another payment.",
      "خرید از فروشگاه در حال بررسی است. پیش از پرداخت دوباره، چند دقیقه بعد وضعیت را تازه کنید.",
      "د پلورنځي پېرود کتل کېږي. له بلې تادیې مخکې څو دقیقې وروسته حالت تازه کړئ.",
    ),
    previous: tr("Previous checkout", "پرداخت قبلی", "پخوانۍ تادیه"),
    confirm: tr("I wasn’t charged", "پولی از حسابم کسر نشده", "له حسابه مې پیسې نه دي ګرځېدلې"),
    paymentHelp: tr(
      "Get payment help on WhatsApp",
      "راهنمایی پرداخت در واتساپ",
      "په واټس‌اپ کې د تادیې مرسته",
    ),
    paymentHelpMessage: tr(
      "Hello, can you help me check the status of a previous Kaata Gold payment?",
      "سلام، می‌توانید در بررسی وضعیت پرداخت قبلی کاتا گولد به من کمک کنید؟",
      "سلام، ایا د کاټه ګولډ د پخوانۍ تادیې د حالت په کتلو کې راسره مرسته کولای شئ؟",
    ),
    accountHelp: tr(
      "Contact support on WhatsApp",
      "تماس با پشتیبانی در واتساپ",
      "په واټس‌اپ کې له ملاتړ سره اړیکه",
    ),
    accountHelpMessage: tr(
      "Hello, I need help checking my Kaata Gold membership status.",
      "سلام، برای بررسی وضعیت اشتراک کاتا گولد کمک می‌خواهم.",
      "سلام، د خپل کاټه ګولډ ګډون د حالت په کتلو کې مرستې ته اړتیا لرم.",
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
