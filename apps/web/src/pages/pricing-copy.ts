import type { Lang } from "../lib/i18n";

/** Free has everything without `gold`. A number says how many Gold allows. */
type Row = { name: string; gold?: true | number };
type Group = { name: string; rows: readonly Row[] };

// The amounts in these sentences are the ones in WEB_PRO_OFFERS. A test in
// PricingPage.test.tsx compares them.
const en = {
  title: "Kaata is free. Gold is 200 AFN a month.",
  ask: "Hello, I have a question about the price of Kaata.",
  // On the picture that a shared link shows, above 200 and 2,000.
  picture: ["1 month", "1 year"],
  // The two cards at the top. Their names and prices are in lib/i18n.tsx.
  free: "Customers, cash book and hawala. Bills in the phone app.",
  freeNote: "On the phone you can start without an account. Hawala needs a free one.",
  gold: "Everything in Free. Your stock counts itself with every bill, and entries can have photos.",
  table: {
    title: "What you get",
    feature: "What you can do",
    free: "Free",
    gold: "Gold",
    yes: "Included",
    no: "Only with Gold",
    upTo: "Up to {count}",
    // What only Gold has comes first. The rest is in both.
    groups: [
      {
        name: "Your stock",
        rows: [
          { name: "Buy and sell goods, and the stock counts itself", gold: true },
          { name: "Write bills on the web, with goods from your stock", gold: true },
          { name: "A photo of each product", gold: true },
        ],
      },
      {
        name: "More with Gold",
        rows: [
          { name: "Photos with an entry", gold: 4 },
          { name: "A PDF with an entry, up to 4 MB", gold: true },
          { name: "A voice note with an entry, up to 2 minutes", gold: true },
          { name: "Charts of all your kaatas on one page", gold: true },
          { name: "No ad on the first page of the phone app", gold: true },
        ],
      },
      {
        name: "Customers and cash",
        rows: [
          { name: "Customers and what each one owes, in every currency" },
          { name: "Write bills and send them as a PDF, in the phone app" },
          { name: "A link that shows a customer their account" },
          { name: "Cash book, income and expenses" },
          { name: "Hawala journal with slips" },
          { name: "Gold and silver by weight" },
          { name: "Customer groups, credit limits, moving a balance to another customer" },
        ],
      },
      {
        name: "With other people",
        rows: [
          { name: "An account that you and your customer both see" },
          { name: "Helpers, and what each one may do" },
          { name: "WhatsApp reminders, statements as PDF or CSV" },
          { name: "Several kaatas, each with its own charts" },
        ],
      },
      {
        name: "Safe and always with you",
        rows: [
          { name: "Backup and sync. Your books come back on a new phone" },
          { name: "Works without internet, on the phone" },
          { name: "A lock for the app, on the phone" },
        ],
      },
    ] as readonly Group[],
    note: "Hawala, backup, sharing and helpers need an account, which is free. In the phone app, photos, PDFs and voice notes go with a bill too. One kaata holds up to 512 MB of them.",
  },
  pay: {
    title: "How to pay for Gold",
    points: [
      {
        title: "Choose 1 month or 1 year",
        body: "Tap a price below. Sign in with the account you use in the app. No account yet? Make a free one and sign in to the app with it too.",
      },
      {
        title: "Pay with HesabPay",
        body: "No HesabPay? The same page has a button to write to us. Then pay with Atoma Pay, a hawala to Sarai Shahzada or another way.",
      },
      {
        title: "Gold starts",
        body: "With HesabPay it starts by itself. If you pay in the chat, a person from Kaata checks it and switches Gold on.",
      },
    ],
    note: "Gold belongs to your account. It works on your Android phone, your iPhone and your computer.",
  },
  end: {
    title: "When Gold ends, nothing is deleted.",
    stays: {
      title: "This goes on as before",
      points: [
        "Your customers, cash book and hawala, and bills in the phone app",
        "Your saved stock and its history. You can still see both",
        "The photos, PDFs and voice notes you added. They still open",
      ],
    },
    waits: {
      title: "This waits until you buy Gold again",
      points: [
        "Changes to your stock. The count stands still",
        "New bills on the web",
        "New photos, PDFs and voice notes",
        "The charts of all your kaatas together",
        "Bills with goods from your stock. They open, but you can’t delete them or change their goods",
      ],
    },
    note: "The ad on the first page of the phone app can come back. You can buy more time while Gold is still running. The time you paid for adds up.",
  },
  // The other questions are in lib/i18n.tsx, because the main page has them too.
  trial: [
    "Can I try Gold first?",
    "Buy one month for 200 AFN and see if it helps you. It ends by itself, and nothing you saved is deleted.",
  ],
  closing: {
    title: "Start for free. Decide about Gold later.",
    body: "The free version has no time limit.",
  },
};

const fa: typeof en = {
  title: "کاتا رایگان است. گولد ماهانه 200 افغانی است.",
  ask: "سلام، دربارۀ قیمت کاتا یک سوال دارم.",
  // On the picture that a shared link shows, above 200 and 2,000.
  picture: ["1 ماه", "1 سال"],
  // The two cards at the top. Their names and prices are in lib/i18n.tsx.
  free: "حساب مشتری‌ها، دفتر نقدی و حواله. بل در اپ موبایل.",
  freeNote: "در موبایل بدون حساب هم شروع کرده می‌توانید. برای حواله حساب رایگان لازم است.",
  gold: "همهٔ امکانات کاتای رایگان را دارید. با هر بل موجودی خودش حساب می‌شود. با هر ثبت عکس هم گذاشته می‌توانید.",
  table: {
    title: "چه امکاناتی دارید؟",
    feature: "چه کار کرده می‌توانید؟",
    free: "رایگان",
    gold: "گولد",
    yes: "دارد",
    no: "فقط با گولد",
    upTo: "تا {count}",
    // What only Gold has comes first. The rest is in both.
    groups: [
      {
        name: "موجودی گدام‌تان",
        rows: [
          { name: "جنس بخرید و بفروشید، موجودی خودش حساب می‌شود", gold: true },
          { name: "در وب برای جنس‌های گدام بل بنویسید", gold: true },
          { name: "یک عکس از هر جنس", gold: true },
        ],
      },
      {
        name: "گولد دیگر چه دارد؟",
        rows: [
          { name: "عکس با هر ثبت", gold: 4 },
          { name: "یک PDF تا 4 میگابایت با هر ثبت", gold: true },
          { name: "یک پیام صوتی تا 2 دقیقه با هر ثبت", gold: true },
          { name: "نمودار همهٔ کاتاها در یک صفحه", gold: true },
          { name: "در صفحۀ اول اپ موبایل تبلیغ نیست", gold: true },
        ],
      },
      {
        name: "مشتری‌ها و پول نقد",
        rows: [
          { name: "مشتری‌ها و قرض هر نفر به هر واحد پول" },
          { name: "در اپ موبایل بل بنویسید و به شکل PDF بفرستید" },
          { name: "لینکی که مشتری حسابش را ببیند" },
          { name: "دفتر نقدی، دخل و خرچ" },
          { name: "دفتر حواله با رسید" },
          { name: "طلا و نقره به وزن" },
          { name: "گروپ‌های مشتری‌ها، حد قرض و انتقال بیلانس به حساب مشتری دیگر" },
        ],
      },
      {
        name: "با دیگران",
        rows: [
          { name: "حسابی که شما و مشتری هر دو می‌بینید" },
          { name: "همکاران و صلاحیت هر نفر" },
          { name: "یادآوری در واتساپ، صورت حساب به شکل PDF یا CSV" },
          { name: "چند کاتا با نمودارهای جداگانه" },
        ],
      },
      {
        name: "محفوظ و همیشه با شما",
        rows: [
          { name: "نسخۀ پشتیبان و همگام‌سازی. در موبایل نو حساب‌هایتان برمی‌گردد" },
          { name: "در موبایل بدون انترنت کار می‌کند" },
          { name: "قفل اپ در موبایل" },
        ],
      },
    ],
    note: "برای حواله، نسخۀ پشتیبان، شریک ساختن حساب و کار با همکاران، حساب رایگان لازم است. در اپ موبایل به بل هم عکس، PDF و پیام صوتی اضافه کرده می‌توانید. در هر کاتا تا 512 میگابایت از این‌ها جا می‌شود.",
  },
  pay: {
    title: "پول گولد را چطور بپردازید؟",
    points: [
      {
        title: "1 ماه یا 1 سال را انتخاب کنید",
        body: "روی یکی از قیمت‌های پایین بزنید. با همان حسابی که در اپ دارید وارد شوید. حساب ندارید؟ یک حساب رایگان بسازید و در اپ هم با همان حساب وارد شوید.",
      },
      {
        title: "با حساب‌پی بپردازید",
        body: "حساب‌پی ندارید؟ در همان صفحه دکمۀ پیام را بزنید و به ما بنویسید. بعد با اتوما پی، حواله به سرای شهزاده یا از راه دیگر بپردازید.",
      },
      {
        title: "گولد فعال می‌شود",
        body: "با حساب‌پی گولد خودش فعال می‌شود. اگر از راه چت پول بدهید، یک نفر از کاتا پرداخت‌تان را چک می‌کند و گولد را فعال می‌کند.",
      },
    ],
    note: "گولد به حساب‌تان وصل است. در موبایل اندروید، آیفون و کمپیوترتان کار می‌کند.",
  },
  end: {
    title: "گولد که تمام شود، هیچ چیز پاک نمی‌شود.",
    stays: {
      title: "مثل پیش کار می‌کند",
      points: [
        "حساب مشتری‌ها، دفتر نقدی، حواله و بل در اپ موبایل",
        "موجودی ثبت‌شده و سابقه‌اش را هنوز دیده می‌توانید",
        "عکس‌ها، PDF و پیام‌های صوتی که اضافه کرده‌اید، هنوز باز می‌شوند",
      ],
    },
    waits: {
      title: "برای این کارها باید دوباره گولد بخرید",
      points: [
        "تغییر موجودی. تعداد ثابت می‌ماند",
        "بل نو در وب",
        "عکس، PDF و پیام صوتی نو",
        "نمودار همهٔ کاتاها یکجا",
        "اگر در بل جنس از گدام باشد، بل باز می‌شود، ولی نمی‌توانید آن را پاک کنید یا جنس‌هایش را تغییر بدهید",
      ],
    },
    note: "شاید تبلیغ دوباره در صفحۀ اول اپ موبایل بیاید. تا گولد فعال است، باز هم وقت خریده می‌توانید. هر قدر وقت بخرید به وقت باقی‌مانده اضافه می‌شود.",
  },
  // The other questions are in lib/i18n.tsx, because the main page has them too.
  trial: [
    "اول گولد را امتحان کرده می‌توانم؟",
    "یک ماه را به 200 افغانی بخرید و ببینید به کارتان می‌آید یا نه. خودش تمام می‌شود و هرچه ثبت کرده‌اید، می‌ماند.",
  ],
  closing: {
    title: "رایگان شروع کنید. دربارۀ گولد بعد تصمیم بگیرید.",
    body: "کاتای رایگان محدودیت زمانی ندارد.",
  },
};

const ps: typeof en = {
  title: "کاټه وړیا ده. ګولډ د میاشتې 200 افغانۍ دی.",
  ask: "سلام، د کاټې د بیې په اړه یوه پوښتنه لرم.",
  // On the picture that a shared link shows, above 200 and 2,000.
  picture: ["1 میاشت", "1 کال"],
  // The two cards at the top. Their names and prices are in lib/i18n.tsx.
  free: "د پېرودونکو حسابونه، د نغدو کتاب او حواله. بلونه په موبایل اپ کې.",
  freeNote: "په موبایل کې بې له حسابه پیل کولی شئ. حوالې ته وړیا حساب پکار دی.",
  gold: "د وړیا کاټې هر څه لرئ. له هر بل سره زېرمه په خپله حسابېږي. له ثبت سره انځور هم زیاتولی شئ.",
  table: {
    title: "څه درکوي؟",
    feature: "څه کولی شئ؟",
    free: "وړیا",
    gold: "ګولډ",
    yes: "شته",
    no: "یوازې له ګولډ سره",
    upTo: "تر {count} پورې",
    // What only Gold has comes first. The rest is in both.
    groups: [
      {
        name: "ستاسو زېرمه",
        rows: [
          { name: "توکي وپېرئ او وپلورئ، زېرمه په خپله حسابېږي", gold: true },
          { name: "په وېب کې د زېرمې د توکو بل ولیکئ", gold: true },
          { name: "د هر توکي یو انځور", gold: true },
        ],
      },
      {
        name: "ګولډ نور څه لري؟",
        rows: [
          { name: "له ثبت سره انځورونه", gold: 4 },
          { name: "له ثبت سره یو PDF تر 4 مېګابایټو پورې", gold: true },
          { name: "له ثبت سره تر 2 دقیقو یو غږیز یادښت", gold: true },
          { name: "د ټولو کاټو چارټونه په یوه پاڼه کې", gold: true },
          { name: "د موبایل اپ پر لومړۍ پاڼه اعلان نشته", gold: true },
        ],
      },
      {
        name: "پېرودونکي او نغدې پیسې",
        rows: [
          { name: "پېرودونکي او د هر یوه پور په هر ډول پیسو" },
          { name: "په موبایل اپ کې بل ولیکئ او د PDF په بڼه یې ولېږئ" },
          { name: "لینک چې پېرودونکی خپل حساب پرې ویني" },
          { name: "د نغدو کتاب، عاید او لګښتونه" },
          { name: "د حوالو دفتر له رسیدونو سره" },
          { name: "سره او سپین زر په وزن" },
          { name: "د پېرودونکو ډلې، د پور حدونه او د بل پېرودونکي حساب ته د بیلانس لېږد" },
        ],
      },
      {
        name: "له نورو سره",
        rows: [
          { name: "یو حساب چې تاسو او پېرودونکی مو دواړه وینئ" },
          { name: "همکاران او د هر یوه واک" },
          { name: "په واټس‌اپ کې یادونې، د حساب پاڼه په PDF یا CSV کې" },
          { name: "څو کاټې، د هرې کاټې جلا چارټونه" },
        ],
      },
      {
        name: "خوندي او تل درسره",
        rows: [
          { name: "شاتړ او همغږي. په نوي موبایل کې مو حسابونه بېرته راځي" },
          { name: "په موبایل کې بې له انټرنېټه کار کوي" },
          { name: "په موبایل کې د اپ قلف" },
        ],
      },
    ],
    note: "د حوالې، شاتړ، د حساب شریکولو او له همکارانو سره د کار لپاره وړیا حساب پکار دی. په موبایل اپ کې له بل سره هم انځور، PDF او غږیز یادښت زیاتولی شئ. په هره کاټه کې یې تر 512 مېګابایټو پورې ساتلی شئ.",
  },
  pay: {
    title: "د ګولډ پیسې څنګه ورکړئ؟",
    points: [
      {
        title: "1 میاشت یا 1 کال وټاکئ",
        body: "لاندې پر یوه بیه ووهئ. په هماغه حساب ننوځئ چې په اپ کې یې کاروئ. حساب نه لرئ؟ وړیا حساب جوړ کړئ او اپ ته هم په هماغه حساب ننوځئ.",
      },
      {
        title: "په حساب‌پی پیسې ورکړئ",
        body: "حساب‌پی نه لرئ؟ په هماغه پاڼه کې د پیغام تڼۍ ووهئ او راته ولیکئ. بیا په اتوما پی، سرای شهزاده ته په حواله یا په بله لاره پیسې ورکړئ.",
      },
      {
        title: "ګولډ فعالېږي",
        body: "په حساب‌پی ګولډ په خپله فعالېږي. که په چټ کې پیسې ورکړئ، د کاټې یو کس یې ګوري او ګولډ درته فعالوي.",
      },
    ],
    note: "ګولډ مو له حساب سره تړلی دی. ستاسو په انډرایډ موبایل، آیفون او کمپیوټر کې کار کوي.",
  },
  end: {
    title: "چې ګولډ پای ته ورسېږي، هېڅ شی نه ړنګېږي.",
    stays: {
      title: "د پخوا په شان کار کوي",
      points: [
        "د پېرودونکو حسابونه، د نغدو کتاب، حواله او په موبایل اپ کې بلونه",
        "خپله ثبت شوې زېرمه او مخینه یې لا هم لیدلی شئ",
        "کوم انځورونه، PDF او غږیز یادښتونه مو چې زیات کړي، لا هم خلاصولی شئ",
      ],
    },
    waits: {
      title: "دې کارونو ته بیا ګولډ اخیستل پکار دي",
      points: [
        "په زېرمه کې بدلون. د توکو شمېر هماغسې پاتې کېږي",
        "په وېب کې نوي بلونه",
        "نوي انځورونه، PDF او غږیز یادښتونه",
        "د ټولو کاټو چارټونه یو ځای",
        "که په بل کې د زېرمې توکي وي، خلاصېږي، خو نه یې ړنګولی شئ او نه یې توکي بدلولی شئ",
      ],
    },
    note: "کېدای شي د موبایل اپ پر لومړۍ پاڼه بیا اعلان راشي. تر څو چې ګولډ فعال وي، نوره موده هم اخیستلی شئ. نوې موده مو له پاتې مودې سره جمع کېږي.",
  },
  // The other questions are in lib/i18n.tsx, because the main page has them too.
  trial: [
    "لومړی ګولډ ازمویلی شم؟",
    "په 200 افغانیو د یوې میاشتې ګولډ واخلئ او وګورئ چې په کار مو راځي که نه. په خپله پای ته رسېږي او هېڅ خوندي شوی شی مو نه ړنګېږي.",
  ],
  closing: {
    title: "وړیا پیل وکړئ. د ګولډ پرېکړه وروسته وکړئ.",
    body: "وړیا کاټه د وخت حد نه لري.",
  },
};

export const pricingCopy: Record<Lang, typeof en> = { en, fa, ps };
