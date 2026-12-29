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
          { name: "Customer groups, credit limits and transfers" },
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
        body: "No HesabPay? The same page has a button to write to us. Then pay with Atoma Pay or another way.",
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

// These words wait for their translation.
const fa: typeof en = {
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
          { name: "Customer groups, credit limits and transfers" },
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
    ],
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
        body: "No HesabPay? The same page has a button to write to us. Then pay with Atoma Pay or another way.",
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

// These words wait for their translation.
const ps: typeof en = {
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
          { name: "Customer groups, credit limits and transfers" },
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
    ],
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
        body: "No HesabPay? The same page has a button to write to us. Then pay with Atoma Pay or another way.",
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

export const pricingCopy: Record<Lang, typeof en> = { en, fa, ps };
