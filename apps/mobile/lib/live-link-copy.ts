// Every word of the live link, in the three languages. The bill is the paper of
// today, the live link is the account itself, and the two are never mixed up:
// that is why it is called "لینک حساب" and not "live" in Dari and Pashto.
//
// No import on purpose: the website reads this table too.
const en = {
  name: "Live link",
  send: "Send to {name}",
  bill: "Bill",
  billSays: "The account as it is today. It never changes.",
  linkSays: "Always shows the latest balance and tallies.",
  on: "On",

  // Never made
  factNew: "The balance and tallies update automatically.",
  factWho: "Anyone who has the link can see the account of {name}. They can’t write anything.",
  factOff: "You can turn it off whenever you like.",
  make: "Make and send in WhatsApp",

  // On
  isOn: "The link is on",
  isOnSays: "Anyone with the link can view the latest account of {name}.",
  sendWhatsApp: "Send in WhatsApp",
  copy: "Copy link",
  copied: "Link copied",
  others: "To others",
  notes: "Show tally notes",
  notesOff: "Tally notes are hidden.",
  notesOn: "Anyone with the link can read current and future notes.",
  renew: "New link",
  off: "Turn off",

  // Questions
  askNotes: "Show tally notes?",
  askNotesSays:
    "Anyone with the link can read current and future notes on tallies for {name}, including notes on accepted shared tallies.",
  yesNotes: "Show notes",
  noNotes: "Keep hidden",
  askRenew: "Make a new link?",
  askRenewSays:
    "The old link stops for everyone who has it. Send the new one again to those who should see the account.",
  yesRenew: "Make new link",
  noRenew: "Keep this one",
  askOff: "Turn off the link?",
  askOffSays:
    "Then nobody can see the account with this link. Nothing changes in your kaata. Later you can make a new link.",
  yesOff: "Turn off",
  noOff: "Keep it on",

  // Off
  isOff: "The link is off",
  isOffSays: "Links you sent before don’t open any more.",
  makeNew: "Make a new link and send it",
  elsewhere: "It was turned off on another phone or by another member.",
  renewed: "The new link is ready. The old one doesn’t open any more.",

  // What stands in the way
  waitingOne: "1 tally is not sent yet",
  waitingMany: "{count} tallies are not sent yet",
  waitingChange: "The last change is not sent yet",
  waitingMake: "After that you can make the link.",
  waitingSend: "Until then the link shows the account from before. After that you can share it again.",
  offline: "No internet",
  offlineMake: "You need internet to make the link.",
  offlineOn: "You need internet to share or change the link. Whoever has it can still open it.",
  stillOn: "The link is still on",
  stillOnSays: "It couldn’t be turned off. Check your internet and turn it off again.",
  changed: "The link was changed in the meantime",
  changedSays: "This is how it is now. Look at it and choose again.",
  failed: "That didn’t work",
  failedSays: "Try again in a moment.",
  tryAgain: "Try again",
  signIn: "Sign in first",
  signInSays: "The link shows the account from the internet. That needs your Kaata account.",
  signInButton: "Sign in",
  barred: "You can’t send a live link here",
  barredSays: "Ask the owner of this kaata.",
  linksOff: "Links are turned off in this kaata",
  linksOffSays: "The owner can turn on “Send bill links” in the settings of the kaata.",
  closed: "Nobody can open the link right now",
  closedSays: "This customer or the kaata was deleted. If you restore it, the link works again.",
  closedLinks: "Links are turned off in this kaata. When they are on again, the link works again.",
  loading: "Checking the link",
  back: "Back",
  close: "Close",

  // The message with the link
  message: "Salaam {name}.\nThis link always shows your newest account:",
  messageOthers: "This link always shows the newest account of {name}:",
};

export type LiveLinkKey = keyof typeof en;
type Copy = Record<LiveLinkKey, string>;

const fa: Copy = {
  name: "لینک حساب",
  send: "فرستادن به {name}",
  bill: "بیل",
  billSays: "حساب امروز است و دیگر تغییر نمی‌کند.",
  linkSays: "همیشه آخرین حساب را نشان می‌دهد.",
  on: "روشن",

  factNew: "همیشه آخرین حساب را نشان می‌دهد. هر چه بنویسید یا تغییر دهید، خودش آنجا دیده می‌شود.",
  factWho: "هر کسی که لینک را دارد، حساب {name} را می‌بیند. چیزی نوشته نمی‌تواند.",
  factOff: "هر وقت خواستید، خاموشش می‌کنید.",
  make: "ساختن و فرستادن در واتساپ",

  isOn: "لینک روشن است",
  isOnSays: "هر کسی که آن را دارد، آخرین حساب {name} را می‌بیند.",
  sendWhatsApp: "فرستادن در واتساپ",
  copy: "کاپی لینک",
  copied: "لینک کاپی شد",
  others: "به دیگران",
  notes: "یادداشت‌های ثبت‌ها هم دیده شود",
  notesOff: "یادداشت‌های ثبت‌ها پنهان است.",
  notesOn: "هر کسی که لینک را دارد، یادداشت‌ها را می‌خواند، بعدی‌ها را هم.",
  renew: "لینک نو",
  off: "خاموش کردن",

  askNotes: "یادداشت‌های ثبت‌ها هم دیده شود؟",
  askNotesSays:
    "هر کسی که لینک را دارد، یادداشت‌های فعلی و بعدی ثبت‌های {name} را می‌خواند. یادداشت‌های ثبت‌های مشترکِ پذیرفته‌شده هم دیده می‌شود.",
  yesNotes: "دیده شود",
  noNotes: "پنهان بماند",
  askRenew: "لینک نو ساخته شود؟",
  askRenewSays:
    "لینک قبلی برای همه از کار می‌افتد. لینک نو را دوباره به کسانی بفرستید که باید حساب را ببینند.",
  yesRenew: "لینک نو ساخته شود",
  noRenew: "همین بماند",
  askOff: "لینک خاموش شود؟",
  askOffSays:
    "دیگر هیچ‌کس با این لینک حساب را دیده نمی‌تواند. در کاتای شما چیزی تغییر نمی‌کند. بعداً می‌توانید لینک نو بسازید.",
  yesOff: "خاموش شود",
  noOff: "روشن بماند",

  isOff: "لینک خاموش است",
  isOffSays: "لینک‌هایی که قبلاً فرستاده‌اید، دیگر باز نمی‌شوند.",
  makeNew: "ساختن و فرستادن لینک نو",
  elsewhere: "از تلفون دیگر یا به دست عضو دیگر خاموش شده است.",
  renewed: "لینک نو آماده است. لینک قبلی دیگر باز نمی‌شود.",

  waitingOne: "یک ثبت هنوز فرستاده نشده",
  waitingMany: "{count} ثبت هنوز فرستاده نشده",
  waitingChange: "آخرین تغییر هنوز فرستاده نشده",
  waitingMake: "بعد از آن لینک را ساخته می‌توانید.",
  waitingSend: "تا آن وقت لینک، حساب پیش از آن را نشان می‌دهد. بعد از آن دوباره فرستاده می‌توانید.",
  offline: "انترنت نیست",
  offlineMake: "برای ساختن لینک انترنت لازم است.",
  offlineOn: "برای فرستادن یا تغییر لینک انترنت لازم است. کسانی که لینک را دارند، آن را باز کرده می‌توانند.",
  stillOn: "لینک هنوز روشن است",
  stillOnSays: "خاموش نشد. انترنت را ببینید و دوباره خاموشش کنید.",
  changed: "لینک در این میان تغییر کرد",
  changedSays: "حالا این‌طور است. ببینید و دوباره انتخاب کنید.",
  failed: "نشد",
  failedSays: "کمی بعد دوباره کوشش کنید.",
  tryAgain: "دوباره کوشش کنید",
  signIn: "اول وارد حساب‌تان شوید",
  signInSays: "لینک، حساب را از انترنت نشان می‌دهد. برای همین حساب کاتا لازم است.",
  signInButton: "ورود",
  barred: "شما اینجا لینک حساب فرستاده نمی‌توانید",
  barredSays: "از مالک این کاتا بپرسید.",
  linksOff: "لینک‌ها در این کاتا خاموش است",
  linksOffSays: "مالک می‌تواند «ارسال لینک بیل» را در تنظیمات کاتا روشن کند.",
  closed: "حالا هیچ‌کس لینک را باز کرده نمی‌تواند",
  closedSays: "این مشتری یا این کاتا حذف شده است. اگر بازیابی شود، لینک دوباره کار می‌کند.",
  closedLinks: "لینک‌ها در این کاتا خاموش است. اگر دوباره روشن شود، لینک هم کار می‌کند.",
  loading: "لینک بررسی می‌شود",
  back: "بازگشت",
  close: "بستن",

  message: "سلام {name}.\nاین لینک همیشه آخرین حساب شما را نشان می‌دهد:",
  messageOthers: "این لینک همیشه آخرین حساب {name} را نشان می‌دهد:",
};

const ps: Copy = {
  name: "د حساب لینک",
  send: "{name} ته لېږل",
  bill: "بل",
  billSays: "د نن ورځې حساب دی او نور نه بدلېږي.",
  linkSays: "تل وروستی حساب ښيي.",
  on: "چالان",

  factNew: "تل وروستی حساب ښيي. هر څه چې ولیکئ یا بدل کړئ، پخپله هلته ښکاري.",
  factWho: "هر څوک چې لینک لري، د {name} حساب ویني. څه لیکلی نه شي.",
  factOff: "هر وخت چې وغواړئ، بندولی یې شئ.",
  make: "جوړ یې کړئ او په واټساپ کې یې ولېږئ",

  isOn: "لینک چالان دی",
  isOnSays: "هر څوک چې لینک لري، د {name} وروستی حساب ویني.",
  sendWhatsApp: "په واټساپ کې یې ولېږئ",
  copy: "لینک کاپي کړئ",
  copied: "لینک کاپي شو",
  others: "نورو ته",
  notes: "د ثبتونو یادښتونه هم ښکاره شي",
  notesOff: "د ثبتونو یادښتونه پټ دي.",
  notesOn: "هر څوک چې لینک لري، یادښتونه لولي، راتلونکي هم.",
  renew: "نوی لینک",
  off: "بندول",

  askNotes: "د ثبتونو یادښتونه هم ښکاره شي؟",
  askNotesSays:
    "هر څوک چې لینک لري، د {name} د ثبتونو اوسني او راتلونکي یادښتونه لوستلی شي. د منل شوو ګډو ثبتونو یادښتونه هم ښکاري.",
  yesNotes: "ښکاره دې شي",
  noNotes: "پټ دې پاتې شي",
  askRenew: "نوی لینک جوړ شي؟",
  askRenewSays:
    "پخوانی لینک د ټولو لپاره له کاره لوېږي. نوی لینک بیا هغو ته ولېږئ چې باید حساب وویني.",
  yesRenew: "نوی لینک جوړ شي",
  noRenew: "همدا دې پاتې شي",
  askOff: "لینک بند شي؟",
  askOffSays:
    "بیا به هېڅوک په دې لینک حساب ونه ویني. ستاسو په کاټه کې هېڅ نه بدلېږي. وروسته نوی لینک جوړولی شئ.",
  yesOff: "بند دې شي",
  noOff: "چالان دې پاتې شي",

  isOff: "لینک بند دی",
  isOffSays: "هغه لینکونه چې مخکې مو لېږلي، نور نه پرانیستل کېږي.",
  makeNew: "نوی لینک جوړ کړئ او ولېږئ",
  elsewhere: "له بل ټیلیفون څخه یا د بل غړي له خوا بند شوی دی.",
  renewed: "نوی لینک چمتو دی. پخوانی لینک نور نه پرانیستل کېږي.",

  waitingOne: "یو ثبت لا نه دی لېږل شوی",
  waitingMany: "{count} ثبتونه لا نه دي لېږل شوي",
  waitingChange: "وروستی بدلون لا نه دی لېږل شوی",
  waitingMake: "له هغې وروسته لینک جوړولی شئ.",
  waitingSend: "تر هغه وخته لینک مخکینی حساب ښيي. له هغې وروسته یې بیا لېږلی شئ.",
  offline: "انټرنېټ نشته",
  offlineMake: "د لینک جوړولو لپاره انټرنېټ ته اړتیا ده.",
  offlineOn: "د لینک لېږلو یا بدلولو لپاره انټرنېټ ته اړتیا ده. څوک چې لینک لري، پرانیستلی یې شي.",
  stillOn: "لینک لا هم چالان دی",
  stillOnSays: "بند نه شو. انټرنېټ وګورئ او بیا یې بند کړئ.",
  changed: "لینک په دې منځ کې بدل شو",
  changedSays: "اوس داسې دی. ویې ګورئ او بیا وټاکئ.",
  failed: "ونه شو",
  failedSays: "لږ وروسته بیا هڅه وکړئ.",
  tryAgain: "بیا هڅه وکړئ",
  signIn: "لومړی خپل حساب ته ننوځئ",
  signInSays: "لینک حساب له انټرنېټ څخه ښيي. د دې لپاره د کاټې حساب ته اړتیا ده.",
  signInButton: "ننوتل",
  barred: "تاسو دلته د حساب لینک نه شئ لېږلی",
  barredSays: "د دې کاټې له مالک څخه وپوښتئ.",
  linksOff: "په دې کاټه کې لینکونه بند دي",
  linksOffSays: "مالک د کاټې په امستنو کې «د بشپړ حساب لینک» چالانولی شي.",
  closed: "اوس هېڅوک لینک نه شي پرانیستلی",
  closedSays: "دا پېرودونکی یا دا کاټه ړنګه شوې ده. که بېرته راوستل شي، لینک بیا کار کوي.",
  closedLinks: "په دې کاټه کې لینکونه بند دي. که بیا چالان شي، دا لینک هم کار کوي.",
  loading: "لینک کتل کېږي",
  back: "شاته",
  close: "تړل",

  message: "سلام {name}.\nدا لینک تل ستاسو وروستی حساب ښيي:",
  messageOthers: "دا لینک تل د {name} وروستی حساب ښيي:",
};

export const liveLinkCopy = { en, fa, ps };

/** One of the texts, with its values in place. The caller isolates names. */
export function liveLinkText(
  lang: keyof typeof liveLinkCopy,
  key: LiveLinkKey,
  values: Readonly<Record<string, string>> = {},
): string {
  return liveLinkCopy[lang][key].replace(/\{(\w+)\}/g, (all, name: string) => values[name] ?? all);
}
