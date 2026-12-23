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
    choose: tr("Choose how long you want Gold", "مدت گولد را انتخاب کنید", "د ګولډ موده وټاکئ"),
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
    price: (minor: number) => {
      const amount = new Intl.NumberFormat(locale === "en" ? "en-US" : locale + "-AF", {
        maximumFractionDigits: 2,
        numberingSystem: locale === "en" ? "latn" : "arabext",
      }).format(minor / 100);
      return amount + tr(" AFN", " افغانی", " افغانۍ");
    },
    buyWhatsApp: tr(
      "Request invoice on WhatsApp",
      "درخواست فاکتور در واتساپ",
      "په واټس‌اپ کې بېل وغواړئ",
    ),
    renewWhatsApp: tr(
      "Request renewal invoice on WhatsApp",
      "درخواست فاکتور تمدید در واتساپ",
      "په واټس‌اپ کې د نوي کولو بېل وغواړئ",
    ),
    invoiceHint: tr(
      "Review and send the draft in WhatsApp. We’ll check your Kaata account and send an invoice before you pay.",
      "پیام آماده را در واتساپ بخوانید و بفرستید. پیش از پرداخت، حساب کاتای شما را بررسی می‌کنیم و فاکتور می‌فرستیم.",
      "په واټس‌اپ کې پیغام وګورئ او ویې لېږئ. مخکې له تادیې مو د کاټې حساب ګورو او بېل درلېږو.",
    ),
    invoiceRequest: (renew: boolean, months: 1 | 12, price: string) =>
      tr(
        `Hello, please send me an invoice to ${renew ? "renew" : "buy"} Kaata Gold for ${months === 1 ? "one month" : "one year"} at ${price}.`,
        `سلام، لطفاً برای ${renew ? "تمدید" : "خرید"} بستهٔ ${months === 1 ? "یک‌ماهه" : "یک‌ساله"} کاتا گولد به ${price} برایم فاکتور بفرستید.`,
        `سلام، مهرباني وکړئ د کاټه ګولډ د ${months === 1 ? "یوې میاشتې" : "یوه کال"} لپاره د ${renew ? "نوي کولو" : "پېرودلو"} بېل راولېږئ. بیه یې ${price} ده.`,
      ),
    noOffers: tr(
      "Prices are unavailable. Refresh to try again.",
      "قیمت‌ها در دسترس نیست. وضعیت را دوباره تازه کنید.",
      "بیې نه ښکاري. حالت بیا تازه کړئ.",
    ),
    salesUnavailable: tr(
      "Couldn’t open Gold sales on WhatsApp. Try again.",
      "گفتگو با فروش گولد در واتساپ باز نشد. دوباره تلاش کنید.",
      "په واټس‌اپ کې د ګولډ پلور خبرې خلاصې نه شوې. بیا هڅه وکړئ.",
    ),
    payOnline: tr(
      "Pay online with HesabPay",
      "پرداخت آنلاین با حساب‌پی",
      "په حساب‌پی آنلاین تادیه وکړئ",
    ),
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
      "Hi, Kaata couldn’t confirm my Gold checkout. Can you check what happened?",
      "سلام، کاتا نتوانست پرداخت گولد را تأیید کند. می‌توانید بررسی کنید چه شده؟",
      "سلام، کاټې د ګولډ تادیه تایید نه کړه. کتلای شئ چې څه شوي؟",
    ),
    storeHelpMessage: tr(
      "Hi, Kaata says the store is still checking my Gold purchase. What should I do?",
      "سلام، کاتا می‌گوید خرید گولد از فروشگاه هنوز در حال بررسی است. چه کار کنم؟",
      "سلام، کاټه وايي چې پلورنځی لا هم د ګولډ پېرود ګوري. څه وکړم؟",
    ),
    expiredHelpMessage: tr(
      "Hi, my Kaata Gold payment link has expired. Can you check the order before I try again?",
      "سلام، مهلت لینک پرداخت کاتا گولد تمام شده. پیش از تلاش دوباره می‌توانید سفارش را بررسی کنید؟",
      "سلام، د کاټه ګولډ د تادیې د لینک وخت تېر شوی. له بیا هڅې مخکې زما غوښتنه کتلای شئ؟",
    ),
    pendingHelpMessage: tr(
      "Hi, Kaata shows an open Gold checkout. Can you check whether the payment went through?",
      "سلام، در کاتا پرداخت گولد هنوز باز است. می‌توانید بررسی کنید که پرداخت انجام شده یا نه؟",
      "سلام، په کاټه کې د ګولډ تادیه لا خلاصه ده. کتلای شئ چې تادیه شوې که نه؟",
    ),
    availabilityHelp: tr(
      "Ask about availability on WhatsApp",
      "پرسش دربارهٔ دسترسی در واتساپ",
      "په واټس‌اپ کې د شتون پوښتنه وکړئ",
    ),
    statusHelp: tr(
      "Get help with this error on WhatsApp",
      "راهنمایی برای این خطا در واتساپ",
      "په واټس‌اپ کې د دې ستونزې مرسته وغواړئ",
    ),
    statusHelpMessage: tr(
      "Hi, the Kaata Gold screen couldn’t load my current plan. How can I fix this?",
      "سلام، صفحهٔ کاتا گولد نتوانست وضعیت اشتراکم را نشان بدهد. چطور این مشکل را حل کنم؟",
      "سلام، د کاټه ګولډ پاڼه زما د ګډون حالت نه شي ښودلی. دا ستونزه څنګه حل کړم؟",
    ),
    availabilityMessage: (storeName: string, unknown: boolean) =>
      unknown
        ? tr(
            `Hi, Kaata couldn’t check whether Gold is available in ${storeName}. What should I check?`,
            `سلام، کاتا نتوانست دسترسی به گولد را در ${storeName} بررسی کند. چه چیز را بررسی کنم؟`,
            `سلام، کاټې په ${storeName} کې د ګولډ شتون ونه شو کتلای. څه وګورم؟`,
          )
        : tr(
            `Hi, Kaata says Gold purchases aren’t available in my ${storeName} region. What does that mean?`,
            `سلام، کاتا می‌گوید خرید گولد برای منطقهٔ حساب ${storeName} من در دسترس نیست. این یعنی چه؟`,
            `سلام، کاټه وايي چې زما د ${storeName} په سیمه کې د ګولډ پېرود نشته. دا څه مانا لري؟`,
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
