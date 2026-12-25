import type { Lang } from "../lib/i18n";

// The main page speaks to the family that buys on credit. The shopkeeper, the
// sarraf and someone who lends to a friend each have a page of their own.
const en = {
  title: "Shop credit, no misunderstandings",
  guide: "Watch the guide",
  ask: "Hello, I have a question about Kaata.",
  demo: {
    label: "Your account at the shop",
    writes: "Haji Karim writes",
    shop: "Haji Karim’s shop",
    goods: {
      flour: { name: "Flour", amount: "1 bag" },
      oil: { name: "Oil", amount: "5 litres" },
      pay: { name: "You pay", amount: "in cash" },
    },
    tap: "Tap one of them",
    notice: "Karim recorded a tally {amount}.",
    now: "now",
    owe: "You owe",
    before: "From before",
    settled: "Settled",
    home: "At home",
    family: ["Father", "Brother", "Uncle"],
    told: "Knows",
  },
  gains: {
    title: "What you gain",
    points: [
      {
        title: "No more asking “how much do we owe?”",
        body: "Every time the shopkeeper writes, you see the amount and the new balance on your phone.",
      },
      {
        title: "Everyone at home knows",
        body: "Add your father, brother and uncle to one kaata. When someone buys on credit, you all see it.",
      },
      {
        title: "One balance for both sides",
        body: "You and the shopkeeper see the same number. If you like, each entry can wait for your approval.",
      },
    ],
  },
  pictures: {
    shops: ["Haji Karim’s shop", "The bakery", "The pharmacy"],
    people: "In your kaata",
    you: "You",
    same: "The same number",
    approve: "Accept",
    reject: "Reject",
  },
  steps: {
    title: "Start in three steps",
    points: [
      { title: "Install Kaata", body: "Free on Android and iPhone." },
      { title: "Add your shopkeeper", body: "Write down what you already owe, too." },
      {
        title: "Send them the link on WhatsApp",
        body: "Once they accept, you both see the same account.",
      },
    ],
  },
  doors: {
    title: "Kaata for what you do",
    personal: {
      title: "Loans between people",
      body: "Who you lent to and who you borrowed from. None of it slips your mind.",
      slips: ["Maryam", "Nargis"],
    },
    inventory: {
      title: "Shop and stockroom",
      body: "Write the bill. Stock, cash and credit add up on their own.",
    },
    hawala: {
      title: "Sarrafi and hawala",
      body: "Hawalas, commission and every sarraf’s account, balanced by the end of the day.",
    },
  },
  closing: {
    title: "Start with your corner shop.",
    body: "It’s free, and you don’t need a bank card.",
  },
};

const fa: typeof en = {
  title: "قرض دکان، بدون غلط‌فهمی",
  guide: "ویدیوی راهنما را ببینید",
  ask: "سلام، دربارهٔ کاتا یک سوال دارم.",
  demo: {
    label: "حساب شما نزد دکاندار",
    writes: "حاجی کریم می‌نویسد",
    shop: "دکان حاجی کریم",
    goods: {
      flour: { name: "آرد", amount: "1 بوجی" },
      oil: { name: "روغن", amount: "5 لیتر" },
      pay: { name: "پول دادید", amount: "نقد" },
    },
    tap: "یکی را بزنید",
    notice: "کریم یک مبلغ {amount} ثبت کرد.",
    now: "حالا",
    owe: "قرض شما",
    before: "از قبل",
    settled: "تصفیه شد",
    home: "در خانهٔ شما",
    family: ["پدر", "برادر", "کاکا"],
    told: "خبر شد",
  },
  gains: {
    title: "فایده‌اش برای شما",
    points: [
      {
        title: "دیگر نمی‌پرسید «حساب ما چند شد؟»",
        body: "هر بار که دکاندار می‌نویسد، مبلغ و باقی‌ماندهٔ تازه را در تلفون‌تان می‌بینید.",
      },
      {
        title: "تمام خانه خبر است",
        body: "پدر، برادر و کاکا را در یک کاتا اضافه کنید. هر کس از دکان چیزی بگیرد، همه می‌بینند.",
      },
      {
        title: "حساب هر دو طرف یکی است",
        body: "شما و دکاندار همان یک عدد را می‌بینید. اگر بخواهید، هر ثبت اول از شما تأیید می‌خواهد.",
      },
    ],
  },
  pictures: {
    shops: ["دکان حاجی کریم", "نانوایی", "دواخانه"],
    people: "در کاتای شما",
    you: "شما",
    same: "همان یک عدد",
    approve: "تأیید",
    reject: "رد کردن",
  },
  steps: {
    title: "در سه قدم شروع کنید",
    points: [
      { title: "کاتا را نصب کنید", body: "در اندروید و آیفون رایگان است." },
      { title: "نام دکاندارتان را بنویسید", body: "قرضی را که تا امروز دارید هم بنویسید." },
      {
        title: "لینک را در واتساپ برایش بفرستید",
        body: "وقتی قبول کرد، هر دو همان یک حساب را می‌بینید.",
      },
    ],
  },
  doors: {
    title: "کاتا برای کار شما",
    personal: {
      title: "قرض‌های شخصی",
      body: "به کی دادید، از کی گرفتید. هیچ‌کدام از یادتان نمی‌رود.",
      slips: ["مریم", "نرگس"],
    },
    inventory: {
      title: "دکان و گدام",
      body: "بل می‌نویسید؛ گدام، نقد و قرض خودش حساب می‌شود.",
    },
    hawala: {
      title: "صرافی و حواله",
      body: "حواله، کمیشن و حساب هر صراف، آخر روز جور است.",
    },
  },
  closing: {
    title: "از قرض دکان سر کوچه شروع کنید.",
    body: "رایگان است و به کارت بانکی نیاز ندارد.",
  },
};

const ps: typeof en = {
  title: "د دوکان پور، بې غلط‌فهمۍ",
  guide: "د لارښوونې ویډیو وګورئ",
  ask: "سلام، د کاټې په اړه یوه پوښتنه لرم.",
  demo: {
    label: "له دوکاندار سره ستاسو حساب",
    writes: "حاجي کریم لیکي",
    shop: "د حاجي کریم دوکان",
    goods: {
      flour: { name: "اوړه", amount: "1 بوجۍ" },
      oil: { name: "غوړي", amount: "5 لیتره" },
      pay: { name: "پیسې مو ورکړې", amount: "نغدې" },
    },
    tap: "یو یې ووهئ",
    notice: "کریم یو مبلغ {amount} ثبت کړ.",
    now: "اوس",
    owe: "ستاسو پور",
    before: "له مخکې",
    settled: "پاک شو",
    home: "ستاسو په کور کې",
    family: ["پلار", "ورور", "تره"],
    told: "خبر شو",
  },
  gains: {
    title: "ستاسو لپاره یې ګټه",
    points: [
      {
        title: "نور به نه پوښتئ «زموږ حساب څومره شو؟»",
        body: "هر ځل چې دوکاندار لیکي، مبلغ او نوی پاتې پور په خپل موبایل کې وینئ.",
      },
      {
        title: "ټول کور خبر وي",
        body: "پلار، ورور او تره په یوه کاټه کې ورزیات کړئ. هر څوک چې له دوکانه څه واخلي، ټول یې ویني.",
      },
      {
        title: "د دواړو خواوو حساب یو دی",
        body: "تاسو او دوکاندار هماغه یو عدد وینئ. که وغواړئ، هر ثبت به لومړی ستاسو تایید غواړي.",
      },
    ],
  },
  pictures: {
    shops: ["د حاجي کریم دوکان", "نانوايي", "درملتون"],
    people: "ستاسو په کاټه کې",
    you: "تاسو",
    same: "هماغه یو عدد",
    approve: "ومنئ",
    reject: "رد کړئ",
  },
  steps: {
    title: "په درېیو ګامونو کې پیل وکړئ",
    points: [
      { title: "کاټه نصب کړئ", body: "په انډرایډ او آیفون کې وړیا ده." },
      { title: "د خپل دوکاندار نوم ولیکئ", body: "هغه پور هم ولیکئ چې تر نن پورې یې لرئ." },
      {
        title: "لینک ورته په واټساپ کې ولېږئ",
        body: "چې ومني، دواړه به هماغه یو حساب وینئ.",
      },
    ],
  },
  doors: {
    title: "کاټه ستاسو د کار لپاره",
    personal: {
      title: "شخصي پورونه",
      body: "چاته مو ورکړل، له چا مو واخیستل. هېڅ یو یې له یاده نه وځي.",
      slips: ["مریم", "نرګس"],
    },
    inventory: {
      title: "دوکان او ګدام",
      body: "بل ولیکئ؛ ګدام، نغدې پیسې او پور په خپله حسابېږي.",
    },
    hawala: {
      title: "صرافي او حواله",
      body: "حواله، کمېشن او د هر صراف حساب د ورځې په پای کې برابر وي.",
    },
  },
  closing: {
    title: "د کوڅې د دوکان له پوره پیل وکړئ.",
    body: "وړیا ده او بانکي کارت ته اړتیا نه لري.",
  },
};

export const homeCopy: Record<Lang, typeof en> = { en, fa, ps };
