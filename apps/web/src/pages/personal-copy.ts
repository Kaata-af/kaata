import type { Lang } from "../lib/i18n";

const en = {
  title: "Never forget who owes you",
  uses: "For household money, sewing, selling from home, or a loan to a friend.",
  ask: "Hello, I have a question about personal loans in Kaata.",
  demo: {
    label: "My notebook",
    book: "My loans",
    scenes: ["You write it", "Some comes back", "A reminder"],
    people: { maryam: "My sister Maryam", shop: "The corner shop", nargis: "Nargis next door" },
    short: { maryam: "Maryam", shop: "Corner shop", nargis: "Nargis" },
    notes: {
      sewing: "Sewing",
      groceries: "Oil and sugar",
      fare: "Taxi fare",
      back: "Paid some back",
    },
    gave: "I gave",
    received: "I received",
    amount: "Amount",
    flip: "Tap to switch between gave and received",
    collect: "Owed to you",
    pay: "You owe",
    total: "Total",
    clear: "Nothing owed",
    reminder: "A message for Maryam",
    me: "Zahra",
    message: [
      "Salaam {name}.",
      "Your kaata at {me}:",
      "🔴 You owe: −{amount} AFN",
      "Let me know if you have any questions.",
    ],
    send: "Kaata writes the message. You send it on WhatsApp.",
    note: "Change an amount, or tap “I gave”.",
  },
  gains: {
    title: "What you gain",
    points: [
      {
        title: "You know who has your money",
        body: "What you’re owed and what you owe add up separately. One look tells you who should pay and whom to pay.",
      },
      {
        title: "Asking is no longer awkward",
        body: "Kaata prepares a polite message with the exact amount. You only send it on WhatsApp.",
      },
      {
        title: "Your notebook has a lock",
        body: "It opens with your fingerprint or your phone’s passcode. It also works without internet and without an account.",
      },
    ],
  },
  pictures: { locked: "Kaata is locked", unlock: "Touch the sensor" },
  steps: {
    title: "Your first loan in one minute",
    points: [
      { title: "Install Kaata", body: "It’s free. You can start without an account." },
      {
        title: "Write the person’s name",
        body: "Your sister, a friend, a neighbour or the shopkeeper.",
      },
      {
        title: "Tap “I gave” or “I received”",
        body: "Write the amount, and that’s it. The balance adds up on its own.",
      },
    ],
  },
  questions: [
    [
      "Will the other person know?",
      "No. They only see it if you share the account with them or send them a message.",
    ],
    [
      "Does it cost anything?",
      "No. Writing down loans is free forever. Kaata Gold is optional and is meant for shops.",
    ],
    [
      "What if I lose my phone?",
      "Sign in with your email, Google or Apple. Kaata then keeps a copy, and your notes come back on a new phone.",
    ],
    [
      "Can I use other currencies?",
      "Yes. Afghani, dollar, euro and others each keep their own balance.",
    ],
  ],
  closing: {
    title: "Write down the first one now, before you forget.",
    body: "It’s free, and you don’t need an account to start.",
  },
};

const fa: typeof en = {
  title: "هیچ قرضی از یادتان نمی‌رود",
  uses: "برای خرج خانه، خیاطی، فروش خانگی یا قرض دوستان.",
  ask: "سلام، دربارهٔ دفتر قرض‌های شخصی در کاتا یک سوال دارم.",
  demo: {
    label: "دفتر من",
    book: "دفتر قرض‌های من",
    scenes: ["می‌نویسید", "پس می‌آید", "یادآوری"],
    people: { maryam: "خواهرم مریم", shop: "دکان سر کوچه", nargis: "نرگس همسایه" },
    short: { maryam: "مریم", shop: "دکان سر کوچه", nargis: "نرگس" },
    notes: {
      sewing: "پول خیاطی",
      groceries: "روغن و بوره",
      fare: "کرایهٔ موتر",
      back: "یک قسمت را پس داد",
    },
    gave: "دادم",
    received: "گرفتم",
    amount: "مبلغ",
    flip: "برای تغییر بین دادم و گرفتم بزنید",
    collect: "طلب شما",
    pay: "قرض شما",
    total: "جمله",
    clear: "قرضی نیست",
    reminder: "پیام برای مریم",
    me: "زهرا",
    message: [
      "سلام {name}.",
      "کاتای شما با {me}:",
      "🔴 قرض شما: −{amount} AFN",
      "اگر سوالی داشتید، خوش می‌شوم کمک کنم.",
    ],
    send: "پیام را کاتا می‌نویسد. شما در واتساپ می‌فرستید.",
    note: "مبلغ را تغییر بدهید یا روی «دادم» بزنید.",
  },
  gains: {
    title: "فایده‌اش برای شما",
    points: [
      {
        title: "می‌دانید پول‌تان نزد کیست",
        body: "طلب و قرض‌تان جدا جمع می‌شود. با یک نگاه می‌بینید از کی بگیرید و به کی بدهید.",
      },
      {
        title: "خواستنش دیگر خجالت ندارد",
        body: "کاتا یک پیام مؤدبانه با مبلغ دقیق آماده می‌کند. شما فقط در واتساپ می‌فرستید.",
      },
      {
        title: "دفترتان قفل دارد",
        body: "با اثر انگشت یا رمز تلفون باز می‌شود. بدون انترنت و بدون ثبت‌نام هم کار می‌کند.",
      },
    ],
  },
  pictures: { locked: "کاتا قفل است", unlock: "انگشت‌تان را بگذارید" },
  steps: {
    title: "اولین قرض در یک دقیقه",
    points: [
      { title: "کاتا را نصب کنید", body: "رایگان است. می‌توانید بدون ثبت‌نام شروع کنید." },
      { title: "نام شخص را بنویسید", body: "خواهر، دوست، همسایه یا دکاندار." },
      {
        title: "«دادم» یا «گرفتم» را بزنید",
        body: "مبلغ را بنویسید و تمام. باقی‌مانده خودش حساب می‌شود.",
      },
    ],
  },
  questions: [
    [
      "طرف مقابل خبر می‌شود؟",
      "نه. فقط وقتی می‌بیند که حساب را با او شریک بسازید یا برایش پیام بفرستید.",
    ],
    ["پولی است؟", "نه. نوشتن قرض‌ها به همیشه رایگان است. کاتا گولد اختیاری و برای دکان‌هاست."],
    [
      "اگر تلفونم گم شود؟",
      "با ایمیل، گوگل یا اپل وارد حساب‌تان شوید. کاتا یک نسخه نگه می‌دارد و یادداشت‌ها در تلفون نو برمی‌گردد.",
    ],
    [
      "با دالر و ارزهای دیگر هم کار می‌کند؟",
      "بلی. افغانی، دالر، یورو و ارزهای دیگر، هر کدام حساب جدا دارد.",
    ],
  ],
  closing: {
    title: "تا یادتان نرفته، اولین قرض را بنویسید.",
    body: "رایگان است و برای شروع به ثبت‌نام نیاز ندارد.",
  },
};

const ps: typeof en = {
  title: "هېڅ پور مو له یاده نه وځي",
  uses: "د کور د خرڅ، خیاطۍ، له کوره د پلور یا ملګرو ته د پور لپاره.",
  ask: "سلام، په کاټه کې د شخصي پورونو د دفتر په اړه یوه پوښتنه لرم.",
  demo: {
    label: "زما دفتر",
    book: "زما د پورونو دفتر",
    scenes: ["لیکئ یې", "بېرته راځي", "یادونه"],
    people: { maryam: "خور مې مریم", shop: "د کوڅې دوکان", nargis: "ګاونډۍ نرګس" },
    short: { maryam: "مریم", shop: "د کوڅې دوکان", nargis: "نرګس" },
    notes: {
      sewing: "د خیاطۍ پیسې",
      groceries: "غوړي او بوره",
      fare: "د موټر کرایه",
      back: "یوه برخه یې بېرته راکړه",
    },
    gave: "ورکړل",
    received: "ترلاسه کړل",
    amount: "مبلغ",
    flip: "د ورکړل او ترلاسه کړل تر منځ د بدلولو لپاره یې ووهئ",
    collect: "ستاسو طلب",
    pay: "ستاسو پور",
    total: "ټول",
    clear: "پور نشته",
    reminder: "مریم ته پیغام",
    me: "زهرا",
    message: [
      "سلام {name}.",
      "له {me} سره ستاسو کاټه:",
      "🔴 ستاسو پور: −{amount} AFN",
      "که کومه پوښتنه لرئ، راته ووایاست.",
    ],
    send: "پیغام کاټه لیکي. تاسو یې په واټساپ کې لېږئ.",
    note: "مبلغ بدل کړئ یا «ورکړل» ووهئ.",
  },
  gains: {
    title: "ستاسو لپاره یې ګټه",
    points: [
      {
        title: "پوهېږئ چې پیسې مو له چا سره دي",
        body: "ستاسو طلب او پور جلا جمع کېږي. په یوه نظر وینئ چې له چا یې واخلئ او چاته یې ورکړئ.",
      },
      {
        title: "غوښتل یې نور شرم نه لري",
        body: "کاټه د سم مبلغ سره یو مؤدبانه پیغام چمتو کوي. تاسو یې یوازې په واټساپ کې لېږئ.",
      },
      {
        title: "دفتر مو قفل لري",
        body: "د ګوتې په نښه یا د موبایل په کوډ خلاصېږي. له انټرنېټ او حساب جوړولو پرته هم کار کوي.",
      },
    ],
  },
  pictures: { locked: "کاټه قفل ده", unlock: "ګوته مو پرې کېږدئ" },
  steps: {
    title: "لومړی پور په یوه دقیقه کې",
    points: [
      { title: "کاټه نصب کړئ", body: "وړیا ده. د حساب له جوړولو پرته یې پیلولی شئ." },
      { title: "د کس نوم ولیکئ", body: "خور، ملګرې، ګاونډۍ یا دوکاندار." },
      {
        title: "«ورکړل» یا «ترلاسه کړل» ووهئ",
        body: "مبلغ ولیکئ او بس. پاتې پیسې په خپله حسابېږي.",
      },
    ],
  },
  questions: [
    ["بل کس خبرېږي؟", "نه. یوازې هغه وخت یې ویني چې حساب ورسره شریک کړئ یا پیغام ورته ولېږئ."],
    ["پیسې غواړي؟", "نه. د پورونو لیکل تل وړیا دي. کاټه ګولډ اختیاري او د دوکانونو لپاره دی."],
    [
      "که موبایل مې ورک شي؟",
      "په برېښنالیک، ګوګل یا اپل سره خپل حساب ته ننوځئ. کاټه یوه کاپي ساتي او یادښتونه مو په نوي موبایل کې بېرته راځي.",
    ],
    [
      "له ډالر او نورو اسعارو سره هم کار کوي؟",
      "هو. افغانۍ، ډالر، یورو او نور اسعار هر یو جلا حساب لري.",
    ],
  ],
  closing: {
    title: "مخکې له دې چې هېر مو شي، لومړی پور ولیکئ.",
    body: "وړیا ده او د پیل لپاره حساب جوړولو ته اړتیا نه لري.",
  },
};

export const personalCopy: Record<Lang, typeof en> = { en, fa, ps };
