type Lang = "en" | "fa" | "ps";

const en = {
  profit: "Profit",
  profitWhy: "How it’s worked out",
  profitTitle: "How profit is worked out",
  uncountedOne: "{count} sale isn’t counted",
  uncounted: "{count} sales aren’t counted",
  sales: "Sales",
  expenses: "Expenses",
  purchases: "Purchases",
  costOfSales: "Cost of goods sold",
  income: "Other income",
  commission: "Hawala commission",
  unknownCost: "Sales with no known cost",
  estimatedCost: "Partly from today’s cost prices",
  needsCost: "Some sales are left out until their products have a cost price.",
  needsRate:
    "Some products are priced in another currency. Edit those sales and enter the exchange rate to count them.",
  openProducts: "Open Products",
  stocked: "You also bought {amount} of goods to sell. They count when you sell them.",
  countedTwice:
    "Do you keep the purchased goods in Products? Then choose them on the purchase, or their cost counts twice.",
};

export const profitCopy: Record<Lang, typeof en> = {
  en,
  fa: {
    profit: "مفاد",
    profitWhy: "چطور حساب شد؟",
    profitTitle: "مفاد چطور حساب شد",
    uncountedOne: "{count} فروش حساب نشده",
    uncounted: "{count} فروش حساب نشده",
    sales: "فروش",
    expenses: "مصارف",
    purchases: "خرید",
    costOfSales: "قیمت تمام‌شدهٔ اجناس فروخته‌شده",
    income: "سایر درآمدها",
    commission: "کمیشن حواله",
    unknownCost: "فروش‌هایی که قیمت خریدشان معلوم نیست",
    estimatedCost: "قسمتی از آن با قیمت خرید امروز",
    needsCost: "بعضی فروش‌ها تا ثبت قیمت خرید اجناسشان در مفاد حساب نمی‌شوند.",
    needsRate:
      "قیمت بعضی اجناس به واحد پول دیگری است. برای حساب شدن مفاد، آن فروش‌ها را ویرایش کنید و نرخ تبادله را بنویسید.",
    openProducts: "باز کردن اجناس",
    stocked: "همچنان به ارزش {amount} جنس برای فروش خریده‌اید. هنگام فروش حساب می‌شود.",
    countedTwice:
      "اگر جنس خریده‌شده در بخش اجناس ثبت است، آن را در همان خرید انتخاب کنید تا قیمتش دو بار کم نشود.",
  },
  ps: {
    profit: "ګټه",
    profitWhy: "څنګه حساب شوه؟",
    profitTitle: "ګټه څنګه حساب شوه",
    uncountedOne: "{count} پلور نه دی حساب شوی",
    uncounted: "{count} پلورونه نه دي حساب شوي",
    sales: "پلور",
    expenses: "لګښتونه",
    purchases: "پېرود",
    costOfSales: "د پلورل شوو توکو لګښت",
    income: "نور عاید",
    commission: "د حوالې کمېشن",
    unknownCost: "هغه پلورونه چې د پېر بیه یې معلومه نه ده",
    estimatedCost: "یوه برخه یې د نن د پېر په بیو",
    needsCost: "ځینې پلورونه تر هغې په ګټه کې نه راځي چې د توکو د پېر بیه یې ثبت شي.",
    needsRate:
      "د ځینو توکو بیه په بل پولي واحد ده. د ګټې د حسابولو لپاره هغه پلورونه سم کړئ او د تبادلې نرخ ولیکئ.",
    openProducts: "توکي پرانیزئ",
    stocked: "همدارنګه مو د پلور لپاره د {amount} په ارزښت توکي پېرلي دي. د پلور پر وخت حسابېږي.",
    countedTwice:
      "که پېرل شوي توکي د توکو په برخه کې ثبت وي، په هماغه پېرود کې یې وټاکئ چې بیه یې دوه ځله کمه نه شي.",
  },
};
