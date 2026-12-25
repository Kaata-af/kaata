// Every word on the Gold page. Short sentences, one action at a time, and the
// price in the reader's own words. Never say what HesabPay asks for on its page:
// Kaata does not control it.
export const goldCopy = {
  en: {
    name: "Kaata Gold",
    back: "Back to your kaatas",
    language: "Language",
    steps: ["Period", "Payment", "Gold starts"],

    headline: "Write the bill. Kaata does the rest.",
    intro:
      "The goods leave your stock. Cash goes into the cash book, and credit onto that customer’s account.",
    locked: "Inventory is part of Kaata Gold.",
    activeHeadline: "Your Gold is active",
    activeIntro: "It runs until {date}. You can add more time whenever you like.",
    gift: "Your free Gold runs until {date}. Time you pay for counts from today, not from that day.",

    month: "1 month",
    year: "1 year",
    monthNote: "A small first step. Renew when you want.",
    yearNote: "About {amount} a month",
    yearDeal: "12 months for the price of {count}",
    getMonth: "Choose 1 month",
    getYear: "Choose 1 year",
    renewMonth: "Add 1 month",
    renewYear: "Add 1 year",
    once: "You pay once. It never renews or takes money by itself.",
    ways: "Pay with HesabPay, Atoma Pay or another way.",
    noOffers: "No period can be bought right now. Please look again later.",

    includes: "What Gold gives you",
    features: {
      stock: ["Stock that counts itself", "Every bill lowers it, so you know what is left."],
      media: ["Photos and voice", "Up to 4 photos and a 2-minute voice note with every entry."],
      metal: ["Gold and silver", "Keep these accounts by weight, beside your money."],
      charts: ["All your kaatas together", "Charts of every kaata on one page."],
    },
    free: "Your kaata, bills and cash book stay free, with or without Gold.",
    after: "If Gold ends, you can still see your saved stock, photos and voice notes.",

    payTitle: "How would you like to pay?",
    change: "Change",
    account: "For this account",
    until: "Active until",
    noExtra:
      "Your free Gold already runs until {date}, so this period would not add any days. You can wait until then.",
    hesab: "HesabPay",
    hesabSteps: [
      "Press the button. HesabPay’s page opens.",
      "Pay {amount} there.",
      "You come back to Kaata, and Gold is active.",
    ],
    pay: "Pay {amount} with HesabPay",
    opening: "Opening HesabPay…",
    openHere: "Nothing opened? Open HesabPay here",
    pin: "Kaata never asks for your HesabPay PIN or code. Give them to no one.",
    closed: "Paying with HesabPay is not possible right now. Write to us on WhatsApp.",
    noHesab: "No HesabPay?",
    otherWays: "Pay with Atoma Pay or another way.",
    other: "Atoma Pay or another way",
    otherNote: "Write to us on WhatsApp. A person from Kaata answers and activates Gold for you.",
    otherReady: "The message is ready. You only have to send it.",
    whatsapp: "Continue on WhatsApp",
    error: "HesabPay could not be opened. Check your internet and try again, or pay on WhatsApp.",
    errorPending: "Your payment page is not ready yet. Wait a minute and try again.",

    askTitle: "Did money leave your HesabPay account?",
    askBody: "On {date} you started a payment of {amount}. It was never confirmed.",
    askNo: "No. Continue to HesabPay",
    askYes: "Yes, money left my account",

    checking: "Checking your payment",
    checkingBody: "Keep this page open. Gold becomes active by itself when HesabPay confirms.",
    slow: "No confirmation yet",
    slowBody:
      "If money left your account, do not pay again. Gold becomes active when the confirmation arrives. We can also check it for you.",
    unpaid: "The payment was not completed",
    unpaidBody: "If no money left your account, you can try again.",
    unread: "The payment could not be checked",
    unreadBody: "Check your internet and try again. Nothing is lost.",
    resume: "Continue the payment",
    again: "Check again",
    charged: "Money left my account",
    otherPeriod: "Choose the period again",
    otherAccount:
      "That payment does not belong to this account. Sign in with the account you paid for, or choose a period here.",

    open: "Unfinished payment: {period}, {amount}",
    ended:
      "Your payment of {amount} from {date} was never confirmed. If money left your account, tell us before you pay again.",

    paid: "Gold is active",
    paidBody: "Until {date}, on your phone too, with this same account.",
    next: "Add your goods",

    loading: "Loading…",
    failed: "Your plan could not be loaded. Your kaatas still work.",
    retry: "Try again",
    help: "Ask us on WhatsApp",
    storePending:
      "The payment you started on your phone is waiting for confirmation. Look again in a few minutes.",
    store:
      "You bought Gold in {store}. Renew or cancel it there. It already works on the web as well.",
  },
  fa: {
    name: "کاتا گولد",
    back: "بازگشت به کاتاهای شما",
    language: "زبان",
    steps: ["مدت", "پرداخت", "فعال شدن گولد"],

    headline: "بل را بنویسید، باقی کار با کاتا",
    intro: "جنس از گدام کم می‌شود. پول نقد به روزنامچه می‌رود و قرض به حساب همان مشتری.",
    locked: "گدام بخشی از کاتا گولد است.",
    activeHeadline: "گولد شما فعال است",
    activeIntro: "تا {date} فعال است. هر وقت خواستید، مدت آن را زیاد کنید.",
    gift: "گولد رایگان شما تا {date} فعال است. مدتی که می‌خرید از امروز حساب می‌شود، نه از آن روز.",

    month: "۱ ماه",
    year: "۱ سال",
    monthNote: "برای شروع. هر وقت خواستید، تمدید کنید.",
    yearNote: "ماهی حدود {amount}",
    yearDeal: "۱۲ ماه به قیمت {count} ماه",
    getMonth: "انتخاب ۱ ماه",
    getYear: "انتخاب ۱ سال",
    renewMonth: "تمدید ۱ ماه",
    renewYear: "تمدید ۱ سال",
    once: "یک بار پرداخت می‌کنید. خودکار تمدید نمی‌شود و پولی خودکار کم نمی‌شود.",
    ways: "با حساب‌پی، اتوما پی یا راه دیگر پرداخت کنید.",
    noOffers: "فعلاً مدتی برای خرید نیست. لطفاً بعداً دوباره ببینید.",

    includes: "گولد به شما چه می‌دهد؟",
    features: {
      stock: ["گدام خودش حساب می‌شود", "با هر بل کم می‌شود؛ همیشه می‌دانید چه مانده است."],
      media: ["عکس و صدا", "تا ۴ عکس و یک پیام صوتی ۲ دقیقه‌ای با هر ثبت."],
      metal: ["طلا و نقره", "حساب آن را به وزن، در کنار پول نگه دارید."],
      charts: ["همهٔ کاتاها یکجا", "نمودار همهٔ کاتاها در یک صفحه."],
    },
    free: "کاتا، بل و روزنامچهٔ شما با گولد یا بی گولد رایگان می‌ماند.",
    after: "اگر گولد تمام شود، گدام، عکس‌ها و صداهای ثبت‌شده را باز هم می‌بینید.",

    payTitle: "چطور پرداخت می‌کنید؟",
    change: "تغییر",
    account: "برای این حساب",
    until: "فعال تا",
    noExtra:
      "گولد رایگان شما تا {date} فعال است؛ این مدت روزی به آن اضافه نمی‌کند. می‌توانید تا آن روز صبر کنید.",
    hesab: "حساب‌پی",
    hesabSteps: [
      "دکمه را بزنید. صفحهٔ حساب‌پی باز می‌شود.",
      "در آنجا {amount} بپردازید.",
      "به کاتا برمی‌گردید و گولد فعال می‌شود.",
    ],
    pay: "پرداخت {amount} با حساب‌پی",
    opening: "حساب‌پی باز می‌شود…",
    openHere: "باز نشد؟ حساب‌پی را از اینجا باز کنید",
    pin: "کاتا هرگز پین یا کد حساب‌پی شما را نمی‌پرسد. آن را به هیچ‌کس ندهید.",
    closed: "پرداخت با حساب‌پی فعلاً ممکن نیست. در واتساپ به ما بنویسید.",
    noHesab: "حساب‌پی ندارید؟",
    otherWays: "با اتوما پی یا راه دیگر پرداخت کنید.",
    other: "اتوما پی یا راه دیگر",
    otherNote:
      "در واتساپ به ما بنویسید. یک نفر از کاتا جواب می‌دهد و گولد را برای‌تان فعال می‌کند.",
    otherReady: "پیام آماده است؛ فقط آن را بفرستید.",
    whatsapp: "ادامه در واتساپ",
    error:
      "حساب‌پی باز نشد. انترنت خود را ببینید و دوباره کوشش کنید، یا از راه واتساپ پرداخت کنید.",
    errorPending: "صفحهٔ پرداخت شما هنوز آماده نیست. یک دقیقه صبر کنید و دوباره کوشش کنید.",

    askTitle: "آیا پول از حساب‌پی شما کم شد؟",
    askBody: "شما در {date} پرداخت {amount} را شروع کردید، اما تأیید آن نرسید.",
    askNo: "نه، ادامه در حساب‌پی",
    askYes: "بلی، پول کم شد",

    checking: "پرداخت شما بررسی می‌شود",
    checkingBody: "این صفحه را باز نگه دارید. همین که حساب‌پی تأیید کند، گولد خودش فعال می‌شود.",
    slow: "تأیید هنوز نرسیده است",
    slowBody:
      "اگر پول از حساب‌تان کم شده است، دوباره پرداخت نکنید. وقتی تأیید برسد، گولد خودش فعال می‌شود. ما هم می‌توانیم آن را بررسی کنیم.",
    unpaid: "پرداخت تکمیل نشد",
    unpaidBody: "اگر پول از حساب‌تان کم نشده است، دوباره کوشش کنید.",
    unread: "پرداخت بررسی نشد",
    unreadBody: "انترنت خود را ببینید و دوباره کوشش کنید. چیزی از دست نرفته است.",
    resume: "ادامهٔ پرداخت",
    again: "بررسی دوباره",
    charged: "پول از حسابم کم شد",
    otherPeriod: "انتخاب دوبارهٔ مدت",
    otherAccount:
      "آن پرداخت برای این حساب نیست. با حسابی وارد شوید که برایش پرداخت کردید، یا مدت را در اینجا انتخاب کنید.",

    open: "پرداخت ناتمام: {period}، {amount}",
    ended:
      "پرداخت {amount} در {date} تأیید نشده است. اگر پول از حساب‌تان کم شده است، پیش از پرداخت دوباره به ما بگویید.",

    paid: "گولد فعال شد",
    paidBody: "تا {date} فعال است؛ در تلفون هم، با همین حساب.",
    next: "جنس‌ها را اضافه کنید",

    loading: "بارگذاری می‌شود…",
    failed: "وضعیت گولد خوانده نشد. کاتاهای شما کار می‌کند.",
    retry: "کوشش دوباره",
    help: "در واتساپ از ما بپرسید",
    storePending: "پرداختی که در تلفون شروع کردید، منتظر تأیید است. چند دقیقه بعد دوباره ببینید.",
    store: "شما گولد را از {store} خریده‌اید. تمدید یا لغو آن هم در همان‌جاست. در وب هم فعال است.",
  },
  ps: {
    name: "کاټه ګولډ",
    back: "بېرته خپلو کاټو ته",
    language: "ژبه",
    steps: ["موده", "پیسې", "د ګولډ فعالېدل"],

    headline: "بل ولیکئ، پاتې کار د کاټې دی",
    intro: "توکي له ګدام کمېږي. نغدې پیسې ورځني دفتر ته ځي او پور د هماغه پېرودونکي حساب ته.",
    locked: "ګدام د کاټه ګولډ برخه ده.",
    activeHeadline: "ستاسو ګولډ فعال دی",
    activeIntro: "تر {date} پورې فعال دی. چې هر وخت وغواړئ، موده یې زیاته کړئ.",
    gift: "ستاسو وړیا ګولډ تر {date} پورې فعال دی. هغه موده چې اخلئ یې له نن ورځې حسابېږي، نه له هغې ورځې.",

    month: "۱ میاشت",
    year: "۱ کال",
    monthNote: "د پیل لپاره. چې هر وخت وغواړئ، نوی یې کړئ.",
    yearNote: "په میاشت کې شاوخوا {amount}",
    yearDeal: "۱۲ میاشتې د {count} میاشتو په بیه",
    getMonth: "۱ میاشت وټاکئ",
    getYear: "۱ کال وټاکئ",
    renewMonth: "۱ میاشت زیاته کړئ",
    renewYear: "۱ کال زیات کړئ",
    once: "یو ځل پیسې ورکوئ. په خپله نه نوی کېږي او په خپله پیسې نه اخلي.",
    ways: "په حساب‌پی، اتوما پی یا بله لاره پیسې ورکړئ.",
    noOffers: "اوس د اخیستلو لپاره موده نشته. مهرباني وکړئ وروسته بیا وګورئ.",

    includes: "ګولډ تاسو ته څه درکوي؟",
    features: {
      stock: ["ګدام په خپله حسابېږي", "له هر بل سره کمېږي؛ تل پوهېږئ چې څه پاتې دي."],
      media: ["انځور او غږ", "له هر ثبت سره تر ۴ انځورونو او یو ۲ دقیقه‌یي غږیز پیغام."],
      metal: ["سره او سپین زر", "حساب یې په وزن، د پیسو تر څنګ وساتئ."],
      charts: ["ټولې کاټې یو ځای", "د ټولو کاټو چارټونه په یوه پاڼه کې."],
    },
    free: "ستاسو کاټه، بل او ورځنی دفتر له ګولډ سره یا بې ګولډه وړیا پاتې کېږي.",
    after: "که ګولډ پای ته ورسېږي، خوندي شوی ګدام، انځورونه او غږونه لا هم وینئ.",

    payTitle: "پیسې څنګه ورکوئ؟",
    change: "بدلول",
    account: "د دې حساب لپاره",
    until: "فعال تر",
    noExtra:
      "ستاسو وړیا ګولډ تر {date} پورې فعال دی؛ دا موده ورته ورځې نه زیاتوي. تر هغې ورځې صبر کولی شئ.",
    hesab: "حساب‌پی",
    hesabSteps: [
      "تڼۍ کېکاږئ. د حساب‌پی پاڼه پرانیستل کېږي.",
      "هلته {amount} ورکړئ.",
      "کاټې ته راستنېږئ او ګولډ فعالېږي.",
    ],
    pay: "په حساب‌پی {amount} ورکړئ",
    opening: "حساب‌پی پرانیستل کېږي…",
    openHere: "پرانیستل نه شو؟ حساب‌پی له دې ځایه پرانیزئ",
    pin: "کاټه هېڅکله ستاسو د حساب‌پی پین یا کوډ نه پوښتي. هېچا ته یې مه ورکوئ.",
    closed: "اوس په حساب‌پی پیسې ورکول ممکن نه دي. په واټساپ کې راته ولیکئ.",
    noHesab: "حساب‌پی نه لرئ؟",
    otherWays: "په اتوما پی یا بله لاره پیسې ورکړئ.",
    other: "اتوما پی یا بله لاره",
    otherNote: "په واټساپ کې راته ولیکئ. د کاټې یو کس ځواب درکوي او ګولډ درته فعالوي.",
    otherReady: "پیغام چمتو دی؛ یوازې ویې لېږئ.",
    whatsapp: "په واټساپ کې دوام",
    error:
      "حساب‌پی پرانیستل نه شو. خپل انټرنېټ وګورئ او بیا هڅه وکړئ، یا د واټساپ له لارې پیسې ورکړئ.",
    errorPending: "ستاسو د پیسو پاڼه لا چمتو نه ده. یوه دقیقه صبر وکړئ او بیا هڅه وکړئ.",

    askTitle: "ایا ستاسو له حساب‌پی پیسې کمې شوې؟",
    askBody: "تاسو په {date} د {amount} ورکول پیل کړل، خو تایید یې راونه رسېد.",
    askNo: "نه، په حساب‌پی کې دوام",
    askYes: "هو، پیسې کمې شوې",

    checking: "ستاسو تادیه کتل کېږي",
    checkingBody: "دا پاڼه پرانیستې پرېږدئ. څنګه چې حساب‌پی تایید کړي، ګولډ په خپله فعالېږي.",
    slow: "تایید لا نه دی رارسېدلی",
    slowBody:
      "که پیسې مو له حسابه کمې شوې وي، بیا یې مه ورکوئ. چې تایید راورسېږي، ګولډ په خپله فعالېږي. موږ یې هم درته کتلی شو.",
    unpaid: "تادیه بشپړه نه شوه",
    unpaidBody: "که پیسې مو له حسابه نه وي کمې شوې، بیا هڅه وکړئ.",
    unread: "تادیه ونه کتل شوه",
    unreadBody: "خپل انټرنېټ وګورئ او بیا هڅه وکړئ. هېڅ شی نه دی ورک شوی.",
    resume: "تادیې ته دوام ورکړئ",
    again: "بیا وګورئ",
    charged: "پیسې مې له حسابه کمې شوې",
    otherPeriod: "موده بیا وټاکئ",
    otherAccount:
      "هغه تادیه د دې حساب نه ده. په هغه حساب ننوځئ چې پیسې مو ورته ورکړې، یا دلته موده وټاکئ.",

    open: "ناتمامه تادیه: {period}، {amount}",
    ended:
      "ستاسو د {amount} تادیه چې په {date} وه، نه ده تایید شوې. که پیسې مو له حسابه کمې شوې وي، له بیا ورکولو مخکې راته ووایاست.",

    paid: "ګولډ فعال شو",
    paidBody: "تر {date} پورې فعال دی؛ په موبایل کې هم، له همدې حساب سره.",
    next: "خپل توکي زیات کړئ",

    loading: "بارېږي…",
    failed: "د ګولډ حالت ونه لوستل شو. ستاسو کاټې کار کوي.",
    retry: "بیا هڅه وکړئ",
    help: "په واټساپ کې له موږ وپوښتئ",
    storePending:
      "هغه تادیه چې په موبایل کې مو پیل کړې، تایید ته په تمه ده. څو دقیقې وروسته بیا وګورئ.",
    store:
      "تاسو ګولډ له {store} اخیستی دی. نوی کول یا لغوه کول یې هم هلته دي. په وېب کې هم فعال دی.",
  },
};
