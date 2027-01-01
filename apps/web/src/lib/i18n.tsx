import {
  createContext,
  type ReactNode,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
} from "react";
import {
  canonicalHref,
  detectLanguage,
  isRtlLanguage,
  isSitePath,
  setShownLanguage,
  type Lang,
} from "./language";
export type { Lang } from "./language";

// Tiny home-rolled i18n for the funnel site, mirroring the mobile app's
// approach (lib/i18n.ts there): three flat string tables with identical keys,
// no framework. Persian follows the same Afghan-Dari vocabulary rules as
// mobile — تلفون not تلفن, دکان not مغازه, کاتا for the product.
//
// The language comes from the address (kaata.af/ps), then the saved choice, then
// Dari. Site.tsx decides this for each visit. A choice persists, and the <html>
// element's lang/dir follow it so the whole page flips to RTL for Dari and Pashto.

const LANG_KEY = "kaata_lang";

const en = {
  // Brand wordmark — Latin in English, Dari script in Persian. Mirrors the
  // mobile app's brand.wordmark key and the door-to-door flyer.
  "brand.wordmark": "kaata.",

  // Header / nav
  "nav.menu": "Menu",
  "nav.personal": "For yourself",
  "nav.shop": "For shops",
  "nav.sarraf": "For sarrafs",
  "nav.download": "Download",
  "nav.getApp": "Get the app",
  "nav.downloadApp": "Download the app",
  "nav.web": "Kaata Web",
  "nav.pricing": "Pricing",

  // Each public page: its browser title, and the line under its headline that
  // search engines show as well. The rest of a page's text is beside the page.
  // The price has a line of its own for them (pricing.search), because a shared
  // link must also say what Kaata is.
  "home.title": "Kaata — A free credit book for shops and homes",
  "home.sub":
    "When the shopkeeper writes something in your account, you get a message with the amount. Everyone at home sees it too.",
  "personal.title": "Kaata — Free notes for personal loans",
  "personal.sub":
    "Who did you lend to? Who did you borrow from? Write it once. Kaata keeps the balance with each person.",
  "inventory.title": "Kaata — Bills, stock and customer credit in one place",
  "inventory.sub":
    "The goods leave your stockroom, the cash goes in your cash book, and the credit goes on that customer’s account.",
  "hawala.title": "Kaata — A free hawala journal for sarrafs",
  "hawala.sub":
    "Write a hawala once. Kaata works out your commission, your cash and your account with every sarraf, and makes the slip for your customer.",
  "pricing.title": "Kaata — Free forever. Gold is 200 AFN a month",
  "pricing.sub": "Gold also counts your stock. One year is 2,000 AFN, so you save 400 AFN.",
  "pricing.search":
    "Kaata is a free app for your customers’ credit, your bills and your cash book. Gold also counts your stock. One year is 2,000 AFN, so you save 400 AFN.",
  "links.title": "Kaata — The app, videos and WhatsApp in one place",
  "links.sub":
    "Get the app, see how it works or ask a person. Every address on this page is Kaata’s own.",

  // Pricing
  "pricing.eyebrow": "Simple pricing",
  "pricing.heading": "Keep your everyday ledger for free.",
  "pricing.banner.title": "What does Kaata Gold add?",
  "pricing.body":
    "Your customers and cash book are free forever, and so are bills in the phone app. Gold also keeps count of your stock.",
  "pricing.free.badge": "Free forever",
  "pricing.free.name": "Kaata Free",
  "pricing.free.currency": "AFN",
  "pricing.free.period": "No time limit",
  "pricing.free.body": "Use Kaata for free on Android, iPhone and the web.",
  "pricing.free.item1": "Automatic backups and sync",
  "pricing.free.item2": "Multiple businesses with separate ledgers",
  "pricing.free.item3": "Team access and permissions",
  "pricing.free.item4": "Offline personal ledgers, many currencies, and gold and silver by weight",
  "pricing.free.item5": "Shared tallies, approvals, notifications and reminders",
  "pricing.free.item6": "PDF / CSV statements and WhatsApp sharing",
  "pricing.free.item7": "Income and expenses, plus a dashboard for each Kaata",
  "pricing.free.item8": "Move a balance to another customer",
  "pricing.free.item9": "Hawala journal with printable slips and WhatsApp or Telegram sharing",
  "pricing.free.note":
    "Sign in and connect to the internet for hawala, sharing, team access and backups. These are free too.",
  "pricing.free.cta": "Get the free app",
  "pricing.pro.badge": "Optional",
  "pricing.pro.name": "Kaata Gold",
  "pricing.pro.body":
    "Write the bill. The goods leave your stock, cash goes into the cash book, and credit onto that customer’s account.",
  "pricing.pro.month": "month",
  "pricing.pro.item1": "Up to 4 photos with every entry",
  "pricing.pro.item2": "A voice note of up to 2 minutes with every entry",
  "pricing.pro.item3": "Stock that counts itself with every bill",
  "pricing.pro.item4": "Charts of all your kaatas on one page",
  "pricing.pro.item5": "A PDF with every entry",
  "pricing.pro.item6": "No ad on the first page of the phone app",
  "pricing.pro.payment": "You pay once. It never renews or takes money by itself.",
  "pricing.pro.ways":
    "Pay with HesabPay, Atoma Pay, a hawala to Sarai Shahzada or another way. It works on your phone and on the web with the same account.",
  "pricing.pro.getMonth": "1 month",
  "pricing.pro.getYear": "1 year",
  "pricing.pro.deal": "12 months for the price of {count}",
  "pricing.pro.saved": "You save {amount}",
  "pricing.more": "Everything in Free and Gold",
  "pricing.reassurance.title": "What happens when Gold ends?",
  "pricing.reassurance.body":
    "Nothing is deleted. Your customers, your cash book and bills in the phone app go on as before. You can still see your saved stock and open your photos, PDFs and voice notes. New ones, changes to your stock and new bills on the web wait until Gold is active again. A bill with goods from your stock waits too: you can open it, but not delete it or change its goods.",
  "pricing.faq.title": "Common questions",
  "pricing.faq.q1": "Do I need an account to start?",
  "pricing.faq.a1":
    "You can start a personal ledger on your phone without signing up or adding a card. Sign in for free to use Kaata on the web.",
  "pricing.faq.q2": "When do I need Gold?",
  "pricing.faq.a2":
    "When you sell goods and want to know what is left. Every bill lowers your stock, and you see what is running out. Gold also adds photos, PDFs and voice notes to entries.",
  "pricing.faq.q3": "Will money be taken automatically?",
  "pricing.faq.a3":
    "No. You pay once, for one month or one year. Gold never renews by itself. When it ends, your ledger stays free.",
  "pricing.faq.q4": "How do I pay for Gold?",
  "pricing.faq.a4":
    "Choose one month or one year and sign in. Pay with HesabPay, and Gold starts by itself. No HesabPay? Write to us on WhatsApp and pay with Atoma Pay, a hawala to Sarai Shahzada or another way. A person from Kaata answers.",
  "pricing.faq.q5": "Do my helpers need Gold too?",
  "pricing.faq.a5":
    "Not for customers, the cash book, or bills in the phone app without goods from your stock. Gold belongs to one person’s account. A helper who should change your stock, write bills on the web or add photos needs their own Gold, and you decide what they may do.",
  "pricing.faq.q6": "Can I buy Gold with an iPhone?",
  "pricing.faq.a6":
    "Yes, here on the website. Sign in with the account you use in the app and pay. Gold then works in the app on your iPhone too.",

  // Feature sections
  "feature.summary":
    "Record a sale on credit, then add each payment as it comes in. Kaata keeps a running balance for every customer, separately in each currency.",
  "feature.open": "See Farhad’s account",
  "feature.back": "Back to balances",
  "feature.title": "From a sale to a settled account.",
  "feature.home": "Kaata showing Bahar Market’s sample customer balances",
  "feature.person": "Farhad’s example account in Kaata with 14,600 AFN left to collect",
  "feature.offline.eyebrow": "Offline entries",
  "feature.offline.body":
    "Start a personal ledger on your phone without signing up. Record a credit sale or a payment even when there’s no signal.",
  "feature.shared.eyebrow": "Shared tallies",
  "feature.shared.body":
    "Invite a customer to see just their account. You can both follow the balance and require approval for each new entry.",
  "feature.businesses.eyebrow": "Separate shops",
  "feature.businesses.body":
    "Keep your shop, side business or partnership in its own Kaata. Switch between them from the home screen without mixing their accounts.",
  "feature.members.eyebrow": "Access Management",
  "feature.members.title": "Choose who can do what.",
  "feature.members.body":
    "Sign in, pick a role and send an invite link. Each teammate joins from their own phone and can see the whole shop ledger.",
  "feature.members.point1": "An editor can record a sale, correct a mistake or delete an entry.",
  "feature.members.point2":
    "A clerk can record a new payment, but can’t change or delete earlier entries.",
  "feature.members.point3":
    "A viewer can check balances and read every entry without changing the ledger.",
  "feature.notifications.eyebrow": "In-app notifications",
  "feature.notifications.body":
    "Your in-app inbox keeps new tallies and review decisions together. Open a tally update to go straight to that entry and see its details.",
  "feature.bills.eyebrow": "Bills and statements",
  "feature.bills.body":
    "Send a PDF with the entries and remaining balance, or share a bill link over WhatsApp. The link opens in a browser, with no app to install.",
  "feature.ping.eyebrow": "WhatsApp reminders",
  "feature.ping.body":
    "Kaata prepares a WhatsApp message with the customer’s balance. Check it, add a bill link if you like, then tap send in WhatsApp.",
  "feature.backup.eyebrow": "Backup and restore",
  "feature.backup.body":
    "Sign in to sync and restore your ledger with Kaata Cloud. You can also connect Google Drive in Backups to save a copy of eligible records in your own Drive and restore it on a new phone. Google sign-in and Drive backup are separate choices.",

  "extras.eyebrow": "For your everyday accounts",
  "extras.currencies.body":
    "Keep AFN, USD and other currencies side by side without mixing their totals.",
  "extras.search.body": "Search notes or exact amounts, and narrow tallies by date.",
  "extras.reminders.body":
    "Set a date to follow up with someone and keep due reminders together in Kaata.",
  "extras.lock.body": "Use an optional app lock to keep your ledger private on your phone.",

  "comparison.eyebrow": "Compare ledger apps",
  "comparison.title": "A closer look at your options.",
  "comparison.caption": "Feature comparison of Kaata, ZoodHesab, Khatabook, DigiKhata and Baxak",
  "comparison.featureLabel": "Feature",
  "comparison.status.yes": "Included",
  "comparison.status.no": "Not included",
  "comparison.status.unknown": "Not confirmed",
  "comparison.csvNote":
    "CSV keeps your entries in a structured table you can open in Excel or prepare for a move to another system.",
  "comparison.with": "Compare Kaata with",
  "comparison.reviewNote": "This comparison draws on Kaata’s assessment and the sources below.",
  "comparison.reviewLink": "Kaata product assessment",
  "comparison.scrollHint":
    "Swipe or scroll sideways to compare all apps. The feature names stay in view.",
  "comparison.unknownNote":
    "A dash means the feature was not confirmed in the sources checked. It does not mean the app lacks it.",
  "comparison.scopeNote":
    "Features can vary by plan, platform and region. Check the provider for current details.",
  "comparison.badgeNote": "Badges clarify pricing or the platform confirmed by the linked source.",
  "comparison.reviewed": "Checked:",
  "comparison.sources": "Sources and scope",
  "comparison.sourceLink": "{brand}: {source}",
  "comparison.note.android": "Android",
  "comparison.note.iphone": "iPhone",
  "comparison.note.googleDrive": "Google Drive",
  "comparison.note.paid": "Paid",
  "comparison.note.freemium": "Free + paid features",
  "comparison.note.iphoneFreemium": "Free + paid features (iPhone)",
  "comparison.sourceKind.website": "Official website",
  "comparison.sourceKind.googlePlay": "Google Play listing",
  "comparison.sourceKind.appStore": "App Store listing",
  "comparison.sourceKind.privacy": "Privacy policy",
  "comparison.sourceKind.help": "Official help",
  "comparison.sourceKind.featureGuide": "Official feature guide",
  "comparison.sourceKind.features": "Official features",
  "comparison.sourceKind.terms": "Terms of service",
  "comparison.sourceKind.publishedCopy": "Official feature details",
  "comparison.feature.staff": "Team members with access roles",
  "comparison.feature.shared": "Two-sided shared tallies",
  "comparison.sharedNote":
    "Shared tallies mean a two-sided account with entry permissions and optional approval.",
  "comparison.feature.withoutAccount": "Start without registration",
  "comparison.feature.freeNoTrial": "Free ledger with no time limit",
  "comparison.feature.csv": "Export ledger data as CSV",

  // Footer
  "footer.tagline": "A ledger for homes, shops and sarrafs. Built in Kabul.",
  "footer.product": "Product",
  "footer.download": "Download",
  "footer.links": "All our links",
  "footer.how": "How it works",
  "footer.inside": "What's inside",
  "footer.company": "Company",
  "footer.contact": "Contact on WhatsApp",
  "footer.privacy": "Privacy",
  "footer.terms": "Terms",
  "footer.deleteAccount": "Delete account",
  "footer.followFacebook": "Follow Kaata on Facebook",
  "footer.followInstagram": "Follow Kaata on Instagram",
  "footer.followTiktok": "Follow Kaata on TikTok",
  "footer.followYoutube": "Follow Kaata on YouTube",
  "footer.followLinkedIn": "Follow Kaata on LinkedIn",
  "footer.copyright": "© 2026 Kaata · Made in Kabul.",
  "footer.owner": "Kaata is a product of KAKA MALEM LTD.",

  // Download page — official store badges.
  "download.title": "Download Kaata",
  "download.sub": "Get the free app for Android or iPhone.",
  "download.scan": "Scan with your phone to download",
  "download.web": "Open Kaata Web",
  "download.webBody": "Sign in on your computer to work with the same ledger as your team.",
  "download.assurance": "Start a personal ledger without signing up or adding a card.",
  "download.appStoreButton": "Download on the App Store",
  "download.playStoreButton": "Get it on Google Play",
  "download.demo.title": "How to use Kaata",
  "download.demo.body": "Watch a short guide to keeping your shop’s accounts in Kaata.",
  "download.demo.youtube": "Watch on YouTube",

  // Not found
  "notFound.kicker": "404",
  "notFound.title": "This page doesn't exist.",
  "notFound.body":
    "The link may be old or mistyped. If someone sent you an invite, ask them for a fresh link.",
  "notFound.back": "Back to Kaata",

  // Invite landing
  "invite.loading": "Loading invitation",
  "invite.kicker": "Invitation",
  "invite.error.unavailable.title": "This invitation isn't available",
  "invite.error.unavailable.body":
    "It may have expired, been revoked, or already been accepted. Ask the person who invited you to send a new link.",
  "invite.error.rateLimited.title": "Too many tries",
  "invite.error.rateLimited.body":
    "We've throttled this link for the moment. Wait {wait} and try again, or ask the inviter to send a fresh link.",
  "invite.error.rateLimited.minutes": "about {count} minutes",
  "invite.error.rateLimited.fallbackWait": "a few minutes",
  "invite.error.network.title": "Can't reach Kaata",
  "invite.error.network.body":
    "Check your connection and try again. If the problem persists, ask the inviter to resend.",
  "invite.error.server.title": "Something went wrong",
  "invite.error.server.body":
    "Try again in a minute. If it keeps failing, ask the inviter to resend.",
  "invite.tryAgain": "Try again",
  "invite.backHome": "Back to Kaata",
  "invite.youreInvited": "You're invited",
  "invite.join": "Join {name}",
  "invite.takeOwnership": "Take ownership of {name}",
  "invite.privacyNote.ownership":
    "Accept in the updated Kaata app using the email the owner invited. You will become the owner and they will stay as an Editor. Opening this page alone does not transfer ownership.",
  "invite.asRole": "as {role}",
  "invite.role.owner": "owner",
  "invite.role.editor": "editor",
  "invite.role.viewer": "viewer",
  "invite.invitedBy": "Invited by",
  "invite.email": "Email",
  "invite.expires": "Expires",
  "invite.expires.expired": "expired",
  "invite.expires.minutes": "in {count} min",
  "invite.expires.hours": "in {count} h",
  "invite.expires.days": "in {count} d",
  "invite.expires.soon": "soon",
  "invite.openInApp": "Open in Kaata",
  "invite.downloadFallback": "Don't have Kaata yet? Download",
  "invite.afterInstall": 'After installing, return to this page and tap "Open in Kaata".',
  "invite.desktopHint": "Open Kaata on your phone, then paste this code into Pending invitations:",
  "invite.codeLabel": "Invitation code",
  "invite.privacyNote.view":
    "Kaata never shows your ledger to anyone outside the people you invite. Accepting this invitation lets you view this shop's entries on your device.",
  "invite.privacyNote.edit":
    "Kaata never shows your ledger to anyone outside the people you invite. Accepting this invitation lets you edit this shop's entries on your device.",

  "home.tab.collect": "To collect",
  "home.tab.pay": "To pay",
  "vaultSettings.role.editor": "Editor",
  "vaultSettings.role.clerk": "Clerk",
  "vaultSettings.role.viewer": "Viewer",
  "feature.balances": "Balances",
};

const fa: Record<keyof typeof en, string> = {
  // Header / nav
  "brand.wordmark": "کاتا.",

  "nav.menu": "فهرست",
  "nav.personal": "برای خودتان",
  "nav.shop": "برای دکان",
  "nav.sarraf": "برای صرافی",
  "nav.download": "دانلود",
  "nav.getApp": "دریافت اپ",
  "nav.downloadApp": "دانلود اپ",
  "nav.web": "کاتای وب",
  "nav.pricing": "قیمت‌ها",

  "home.title": "کاتا — دفتر قرض دکان و خانه، به همیشه رایگان",
  "home.sub":
    "دکاندار که چیزی در حساب‌تان بنویسد، همان لحظه در تلفون‌تان پیام می‌آید که چقدر رسید. تمام خانه خبر می‌شود.",
  "personal.title": "کاتا — دفتر قرض‌های شخصی، به همیشه رایگان",
  "personal.sub":
    "به کی دادید، از کی گرفتید؟ یک بار بنویسید. کاتا باقی‌ماندهٔ هر نفر را نگه می‌دارد.",
  "inventory.title": "کاتا — بل، گدام و قرض مشتری در یک جا",
  "inventory.sub":
    "با هر بل، جنس از گدام کم می‌شود، پول نقد به روزنامچه می‌رود و قرض به حساب همان مشتری.",
  "hawala.title": "کاتا — دفتر رایگان حواله برای صرافان",
  "hawala.sub":
    "حواله را یک بار بنویسید. کاتا کمیشن، پول نقد و حساب هر صراف را جور می‌کند و رسید مشتری را می‌سازد.",
  "pricing.title": "کاتا — برای همیشه رایگان. گولد ماهانه 200 افغانی",
  "pricing.sub": "گولد موجودی گدام را هم حساب می‌کند. یک سال 2,000 افغانی است. 400 افغانی صرفه می‌کنید.",
  "pricing.search":
    "کاتا اپ رایگان برای قرض مشتری‌ها، بل‌ها و دفتر نقدی شماست. گولد موجودی گدام را هم حساب می‌کند. یک سال 2,000 افغانی است. 400 افغانی صرفه می‌کنید.",
  "links.title": "کاتا — اپ، ویدیوها و واتساپ در یک جا",
  "links.sub":
    "اپ را بگیرید، طرز کارش را ببینید یا از یک نفر بپرسید. همهٔ آدرس‌های این صفحه از خود کاتاست.",

  // Pricing
  "pricing.eyebrow": "قیمت‌گذاری ساده",
  "pricing.heading": "حساب‌های روزمره‌تان را رایگان ثبت کنید.",
  "pricing.banner.title": "کاتا گولد چه امکانات بیشتری دارد؟",
  "pricing.body":
    "حساب مشتری‌ها و دفتر نقدی همیشه رایگان است. بل هم در اپ موبایل همیشه رایگان است. گولد موجودی گدام را هم حساب می‌کند.",
  "pricing.free.badge": "به همیشه رایگان",
  "pricing.free.name": "کاتا رایگان",
  "pricing.free.currency": "افغانی",
  "pricing.free.period": "بدون محدودیت زمانی",
  "pricing.free.body": "در اندروید، آیفون و وب از کاتا رایگان استفاده کنید.",
  "pricing.free.item1": "نسخۀ پشتیبان خودکار و همگام‌سازی",
  "pricing.free.item2": "چندین کاروبار با دفترهای حساب جداگانه",
  "pricing.free.item3": "دسترسی اعضای تیم و صلاحیت‌های‌شان",
  "pricing.free.item4": "دفتر حساب شخصی بدون انترنت، چندین واحد پول و حساب طلا و نقره به وزن",
  "pricing.free.item5": "ثبت‌های مشترک، تأییدها، اعلان‌ها و یادآوری‌ها",
  "pricing.free.item6": "صورت‌حساب PDF / CSV و اشتراک‌گذاری در واتساپ",
  "pricing.free.item7": "دخل و خرچ و داشبورد جداگانه برای هر کاتا",
  "pricing.free.item8": "انتقال بیلانس به حساب مشتری دیگر",
  "pricing.free.item9": "روزنامچهٔ حواله با چاپ رسید و ارسال از طریق واتساپ یا تلگرام",
  "pricing.free.note":
    "برای حواله، شریک ساختن حساب، دسترسی تیم و نسخۀ پشتیبان، وارد حساب‌تان شوید و به انترنت وصل شوید. این‌ها هم رایگان است.",
  "pricing.free.cta": "اپ رایگان را بگیرید",
  "pricing.pro.badge": "اختیاری",
  "pricing.pro.name": "کاتا گولد",
  "pricing.pro.body":
    "بل را بنویسید. جنس از گدام کم می‌شود، پول نقد به روزنامچه می‌رود و قرض به حساب همان مشتری.",
  "pricing.pro.month": "ماه",
  "pricing.pro.item1": "تا 4 عکس با هر ثبت",
  "pricing.pro.item2": "یک پیام صوتی تا 2 دقیقه با هر ثبت",
  "pricing.pro.item3": "گدام با هر بل خودش حساب می‌شود",
  "pricing.pro.item4": "نمودار همهٔ کاتاها در یک صفحه",
  "pricing.pro.item5": "یک PDF با هر ثبت",
  "pricing.pro.item6": "در صفحۀ اول اپ موبایل تبلیغ نیست",
  "pricing.pro.payment": "یک بار پرداخت می‌کنید. خودکار تمدید نمی‌شود و پولی خودکار کم نمی‌شود.",
  "pricing.pro.ways":
    "با حساب‌پی، اتوما پی، حواله به سرای شهزاده یا از راه دیگر پرداخت کنید. با همان حساب، در تلفون و وب کار می‌کند.",
  "pricing.pro.getMonth": "1 ماه",
  "pricing.pro.getYear": "1 سال",
  "pricing.pro.deal": "12 ماه به قیمت {count} ماه",
  "pricing.pro.saved": "{amount} صرفه",
  "pricing.more": "همهٔ امکانات کاتای رایگان و گولد",
  "pricing.reassurance.title": "پس از پایان گولد چه می‌شود؟",
  "pricing.reassurance.body":
    "هیچ چیز پاک نمی‌شود. حساب مشتری‌ها، دفتر نقدی و بل در اپ موبایل مثل پیش کار می‌کند. موجودی ثبت‌شده را باز هم می‌بینید و عکس‌ها، فایل‌های PDF و پیام‌های صوتی‌تان را باز کرده می‌توانید. تا گولد دوباره فعال نشود، نمی‌توانید عکس، PDF یا پیام صوتی نو اضافه کنید، موجودی را تغییر بدهید یا در وب بل نو بنویسید. اگر در بل جنس از گدام باشد، بل باز می‌شود، ولی نمی‌توانید آن را پاک کنید یا جنس‌هایش را تغییر بدهید.",
  "pricing.faq.title": "پرسش‌های معمول",
  "pricing.faq.q1": "آیا برای شروع به حساب کاربری نیاز دارم؟",
  "pricing.faq.a1":
    "در تلفون می‌توانید دفتر حساب شخصی را بدون ثبت‌نام یا کارت پرداخت شروع کنید. برای استفاده از کاتا در وب، رایگان وارد حساب شوید.",
  "pricing.faq.q2": "گولد چه وقت به کار می‌آید؟",
  "pricing.faq.a2":
    "وقتی جنس می‌فروشید و می‌خواهید بدانید چه مانده. هر بل موجودی را کم می‌کند و می‌بینید کدام جنس کم مانده. با گولد عکس، PDF و پیام صوتی هم به ثبت اضافه کرده می‌توانید.",
  "pricing.faq.q3": "آیا خودکار از من پول گرفته می‌شود؟",
  "pricing.faq.a3":
    "نخیر. یک بار برای یک ماه یا یک سال پرداخت می‌کنید. گولد خودکار تمدید نمی‌شود. وقتی تمام شود، دفتر حساب شما رایگان می‌ماند.",
  "pricing.faq.q4": "پول گولد را چطور پرداخت کنم؟",
  "pricing.faq.a4":
    "یک ماه یا یک سال را انتخاب کنید و وارد حساب‌تان شوید. با حساب‌پی پرداخت کنید؛ گولد خودش فعال می‌شود. حساب‌پی ندارید؟ در واتساپ به ما بنویسید و با اتوما پی، حواله به سرای شهزاده یا از راه دیگر پرداخت کنید. یک نفر از کاتا جواب می‌دهد.",
  "pricing.faq.q5": "همکارانم هم گولد لازم دارند؟",
  "pricing.faq.a5":
    "برای حساب مشتری‌ها و دفتر نقدی نه. برای بل در اپ موبایل هم نه، اگر در بل جنس از گدام نباشد. گولد به حساب یک نفر وصل است. اگر همکارتان موجودی را تغییر می‌دهد، در وب بل می‌نویسد یا عکس اضافه می‌کند، خودش هم گولد لازم دارد. شما تعیین می‌کنید چه کار کرده می‌تواند.",
  "pricing.faq.q6": "با آیفون گولد خریده می‌توانم؟",
  "pricing.faq.a6":
    "بلی، همین‌جا در وب‌سایت. با همان حسابی که در اپ دارید وارد شوید و پول را بپردازید. بعد گولد در اپ آیفون‌تان هم کار می‌کند.",

  // Feature sections
  "feature.summary":
    "فروش قرضی و هر پرداخت را ثبت کنید. کاتا باقی‌ماندۀ هر مشتری را برای هر واحد پول جداگانه حساب می‌کند.",
  "feature.open": "حساب فرهاد را ببینید",
  "feature.back": "برگشت به باقی‌مانده‌ها",
  "feature.title": "از فروش تا تصفیۀ حساب",
  "feature.home": "بیلانس مشتری‌های نمونۀ بهار مارکیت در کاتا",
  "feature.person": "حساب نمونۀ فرهاد در کاتا با ۱۴٬۶۰۰ افغانی باقی‌ماندۀ قابل وصول",
  "feature.offline.eyebrow": "ثبت بدون انترنت",
  "feature.offline.body":
    "بدون ثبت‌نام در تلفون‌تان یک دفتر حساب شخصی باز کنید. فروش قرضی یا پرداخت را حتی بدون انترنت ثبت کنید.",
  "feature.shared.eyebrow": "حساب‌های مشترک",
  "feature.shared.body":
    "مشتری را دعوت کنید تا فقط حساب خودش را ببیند. هر دو باقی‌مانده را می‌بینید و می‌توانید برای هر ثبت تازه تأیید بخواهید.",
  "feature.businesses.eyebrow": "دکان‌های جداگانه",
  "feature.businesses.body":
    "دکان، کاروبار جانبی یا شراکت خود را در کاتاهای جداگانه نگه دارید. از صفحۀ اصلی میان آن‌ها جابه‌جا شوید، بدون این‌که حساب‌های‌شان مخلوط شود.",
  "feature.members.eyebrow": "مدیریت دسترسی",
  "feature.members.title": "صلاحیت هر همکار را تعیین کنید.",
  "feature.members.body":
    "وارد کاتا شوید، نقش همکارتان را انتخاب کنید و لینک دعوت را بفرستید. هر همکار با تلفون خودش به دفتر حساب می‌پیوندد و تمام حساب‌های دکان را می‌بیند.",
  "feature.members.point1":
    "ویرایشگر می‌تواند فروش را ثبت کند، اشتباه را اصلاح کند یا یک ثبت را حذف کند.",
  "feature.members.point2":
    "ثبت‌کننده می‌تواند پرداخت تازه را ثبت کند، اما ثبت‌های قبلی را تغییر داده یا حذف کرده نمی‌تواند.",
  "feature.members.point3":
    "بیننده می‌تواند باقی‌مانده و تمام ثبت‌ها را ببیند، اما حساب‌ها را تغییر داده نمی‌تواند.",
  "feature.notifications.eyebrow": "اعلان‌های داخل اپ",
  "feature.notifications.body":
    "ثبت‌های تازه و نتیجهٔ بررسی‌ها را در بخش اعلان‌های کاتا یک‌جا دنبال کنید. روی اعلان یک ثبت بزنید تا مستقیم همان ثبت را با جزئیاتش ببینید.",
  "feature.bills.eyebrow": "بل و صورت‌حساب",
  "feature.bills.body":
    "ثبت‌ها و باقی‌ماندهٔ حساب را به شکل PDF بفرستید، یا لینک بل را در واتساپ شریک کنید. شخص مقابل می‌تواند لینک را در مرورگر و بدون نصب کاتا باز کند.",
  "feature.ping.eyebrow": "یادآوری در واتساپ",
  "feature.ping.body":
    "کاتا پیام واتساپ را با باقی‌ماندۀ حساب مشتری آماده می‌کند. پیام را بخوانید، اگر خواستید لینک بل را اضافه کنید و در واتساپ بفرستید.",
  "feature.backup.eyebrow": "نسخۀ پشتیبان و بازیابی",
  "feature.backup.body":
    "برای همگام‌سازی و بازیابی دفتر حساب خود با فضای ابری کاتا وارد حساب شوید. در بخش نسخه‌های پشتیبان می‌توانید گوگل درایو را هم وصل کنید تا یک نسخه از حساب‌های قابل پشتیبان‌گیری در درایو خودتان ذخیره و در تلفون نو بازیابی شود. ورود با گوگل و پشتیبان‌گیری در درایو دو گزینۀ جداگانه‌اند.",

  "extras.eyebrow": "برای حساب‌وکتاب هر روز",
  "extras.currencies.body":
    "حساب افغانی، دالر و ارزهای دیگر را نگه دارید؛ باقی‌ماندهٔ هر کدام جدا می‌ماند.",
  "extras.search.body": "یادداشت یا مبلغ مشخص را جستجو کنید و ثبت‌ها را بر اساس تاریخ محدود کنید.",
  "extras.reminders.body":
    "برای پیگیری حساب یک شخص تاریخ تعیین کنید و یادآوری‌های سررسیده را در کاتا یک‌جا ببینید.",
  "extras.lock.body": "قفل اختیاری اپ را روشن کنید تا حساب‌وکتاب شما روی تلفون محفوظ بماند.",

  "comparison.eyebrow": "مقایسهٔ اپ‌های حساب‌وکتاب",
  "comparison.title": "گزینه‌های خود را روشن‌تر ببینید.",
  "comparison.caption": "مقایسهٔ امکانات Kaata، ZoodHesab، Khatabook، DigiKhata و Baxak",
  "comparison.featureLabel": "امکانات",
  "comparison.status.yes": "شامل است",
  "comparison.status.no": "شامل نیست",
  "comparison.status.unknown": "تأیید نشده",
  "comparison.csvNote":
    "CSV ثبت‌های شما را در یک جدول منظم نگه می‌دارد که می‌توانید در اکسل باز کنید یا برای انتقال به سیستم دیگری آماده سازید.",
  "comparison.with": "مقایسۀ کاتا با",
  "comparison.reviewNote": "این مقایسه بر اساس ارزیابی کاتا و منابع زیر است.",
  "comparison.reviewLink": "ارزیابی محصولات از سوی کاتا",
  "comparison.scrollHint":
    "برای مقایسهٔ همهٔ اپ‌ها، جدول را به پهلو بکشید. نام امکانات در دید می‌ماند.",
  "comparison.unknownNote":
    "خط تیره یعنی این امکان در منابع بررسی‌شده تأیید نشد؛ به این معنی نیست که اپ آن را ندارد.",
  "comparison.scopeNote":
    "امکانات ممکن است با پلان، سیستم‌عامل و منطقه فرق کند. جزئیات تازه را از ارائه‌کننده ببینید.",
  "comparison.badgeNote":
    "برچسب‌ها قیمت‌گذاری یا سیستم‌عاملی را روشن می‌سازند که منبع پیوندشده تأیید می‌کند.",
  "comparison.reviewed": "تاریخ بررسی:",
  "comparison.sources": "منابع و محدودهٔ مقایسه",
  "comparison.sourceLink": "{brand}: {source}",
  "comparison.note.android": "Android",
  "comparison.note.iphone": "iPhone",
  "comparison.note.googleDrive": "Google Drive",
  "comparison.note.paid": "پولی",
  "comparison.note.freemium": "امکانات رایگان و پولی",
  "comparison.note.iphoneFreemium": "امکانات رایگان و پولی (آیفون)",
  "comparison.sourceKind.website": "وب‌سایت رسمی",
  "comparison.sourceKind.googlePlay": "صفحهٔ گوگل پلی",
  "comparison.sourceKind.appStore": "صفحهٔ اپ استور",
  "comparison.sourceKind.privacy": "پالیسی محرمیت",
  "comparison.sourceKind.help": "راهنمای رسمی",
  "comparison.sourceKind.featureGuide": "راهنمای رسمی امکانات",
  "comparison.sourceKind.features": "امکانات رسمی",
  "comparison.sourceKind.terms": "شرایط استفاده",
  "comparison.sourceKind.publishedCopy": "جزئیات رسمی امکانات",
  "comparison.feature.staff": "اعضای تیم با صلاحیت‌های دسترسی",
  "comparison.feature.shared": "ثبت‌های مشترک میان دو طرف",
  "comparison.sharedNote":
    "ثبت‌های مشترک یعنی هر دو طرف یک حساب را دنبال می‌کنند، با صلاحیت ثبت و تأیید اختیاری.",
  "comparison.feature.withoutAccount": "شروع بدون ثبت‌نام",
  "comparison.feature.freeNoTrial": "دفتر حساب رایگان بدون محدودیت زمانی",
  "comparison.feature.csv": "خروجی CSV از معلومات دفتر حساب",

  // Footer
  "footer.tagline": "دفتر حساب برای خانه، دکان و صرافی. ساخت کابل.",
  "footer.product": "محصول",
  "footer.download": "دانلود",
  "footer.links": "همهٔ لینک‌های ما",
  "footer.how": "طرز کار",
  "footer.inside": "چه چیزی داخل آن است",
  "footer.company": "شرکت",
  "footer.contact": "تماس در واتساپ",
  "footer.privacy": "حریم خصوصی",
  "footer.terms": "شرایط استفاده",
  "footer.deleteAccount": "حذف حساب",
  "footer.followFacebook": "کاتا را در فیسبوک دنبال کنید",
  "footer.followInstagram": "کاتا را در اینستاگرام دنبال کنید",
  "footer.followTiktok": "کاتا را در تیک‌تاک دنبال کنید",
  "footer.followYoutube": "کاتا را در یوتیوب دنبال کنید",
  "footer.followLinkedIn": "کاتا را در لینکدین دنبال کنید",
  "footer.copyright": "© 2026 کاتا · ساخت کابل.",
  "footer.owner": "کاتا محصول KAKA MALEM LTD است.",

  // Download page — store badges and video guide.
  "download.title": "دانلود کاتا",
  "download.sub": "اپ رایگان کاتا را برای اندروید یا آیفون بگیرید.",
  "download.scan": "با کمرۀ تلفون‌تان اسکن کنید",
  "download.web": "کاتای وب را باز کنید",
  "download.webBody":
    "در کمپیوتر وارد حساب‌تان شوید تا با همکاران‌تان روی همان دفتر حساب کار کنید.",
  "download.assurance": "دفتر حساب شخصی خود را بدون ثبت‌نام یا کارت پرداخت شروع کنید.",
  "download.appStoreButton": "دانلود از App Store",
  "download.playStoreButton": "دریافت از Google Play",
  "download.demo.title": "طرز استفاده از کاتا",
  "download.demo.body": "این ویدیوی کوتاه نشان می‌دهد چطور حساب دکان‌تان را در کاتا نگه دارید.",
  "download.demo.youtube": "تماشا در یوتیوب",

  // Not found
  "notFound.kicker": "۴۰۴",
  "notFound.title": "این صفحه وجود ندارد.",
  "notFound.body":
    "شاید لینک قدیمی یا غلط نوشته شده باشد. اگر کسی برایتان دعوت‌نامه فرستاده، از او لینک تازه بخواهید.",
  "notFound.back": "برگشت به کاتا",

  // Invite landing
  "invite.loading": "در حال بارگیری دعوت‌نامه",
  "invite.kicker": "دعوت‌نامه",
  "invite.error.unavailable.title": "این دعوت‌نامه در دسترس نیست",
  "invite.error.unavailable.body":
    "شاید منقضی شده، لغو شده یا قبلاً پذیرفته شده باشد. از کسی که شما را دعوت کرده لینک تازه بخواهید.",
  "invite.error.rateLimited.title": "تلاش‌های زیاد",
  "invite.error.rateLimited.body":
    "این لینک فعلاً محدود شده است. {wait} صبر کنید و دوباره امتحان کنید، یا از دعوت‌کننده لینک تازه بخواهید.",
  "invite.error.rateLimited.minutes": "حدود {count} دقیقه",
  "invite.error.rateLimited.fallbackWait": "چند دقیقه",
  "invite.error.network.title": "به کاتا دسترسی نیست",
  "invite.error.network.body":
    "اتصال خود را بررسی کنید و دوباره امتحان کنید. اگر مشکل ادامه داشت، از دعوت‌کننده بخواهید دوباره بفرستد.",
  "invite.error.server.title": "مشکلی پیش آمد",
  "invite.error.server.body":
    "یک دقیقه بعد دوباره امتحان کنید. اگر ادامه داشت، از دعوت‌کننده بخواهید دوباره بفرستد.",
  "invite.tryAgain": "دوباره امتحان کنید",
  "invite.backHome": "برگشت به کاتا",
  "invite.youreInvited": "شما دعوت شده‌اید",
  "invite.join": "به {name} بپیوندید",
  "invite.takeOwnership": "مالکیت {name} را بگیرید",
  "invite.privacyNote.ownership":
    "در نسخهٔ تازهٔ کاتا، با ایمیلی که مالک دعوت کرده است وارد شوید و دعوت را بپذیرید. شما مالک می‌شوید و او به عنوان ویرایشگر می‌ماند. تنها باز کردن این صفحه مالکیت را انتقال نمی‌دهد.",
  "invite.asRole": "به عنوان {role}",
  "invite.role.owner": "مالک",
  "invite.role.editor": "ویرایشگر",
  "invite.role.viewer": "بیننده",
  "invite.invitedBy": "دعوت از طرف",
  "invite.email": "ایمیل",
  "invite.expires": "انقضا",
  "invite.expires.expired": "منقضی شده",
  "invite.expires.minutes": "{count} دقیقه دیگر",
  "invite.expires.hours": "{count} ساعت دیگر",
  "invite.expires.days": "{count} روز دیگر",
  "invite.expires.soon": "به‌زودی",
  "invite.openInApp": "باز کردن در کاتا",
  "invite.downloadFallback": "هنوز کاتا ندارید؟ دانلود",
  "invite.afterInstall": "بعد از نصب، به همین صفحه برگردید و روی «باز کردن در کاتا» بزنید.",
  "invite.desktopHint":
    "کاتا را روی تلفون خود باز کنید و این کود را در «دعوت‌های در انتظار» وارد کنید:",
  "invite.codeLabel": "کود دعوت",
  "invite.privacyNote.view":
    "کاتا هرگز کاتای شما را به کسی بیرون از افراد دعوت‌شده نشان نمی‌دهد. با پذیرفتن این دعوت می‌توانید ثبت‌های این دکان را روی دستگاه خود ببینید.",
  "invite.privacyNote.edit":
    "کاتا هرگز کاتای شما را به کسی بیرون از افراد دعوت‌شده نشان نمی‌دهد. با پذیرفتن این دعوت می‌توانید ثبت‌های این دکان را روی دستگاه خود ویرایش کنید.",

  "home.tab.collect": "وصول",
  "home.tab.pay": "پرداخت",
  "vaultSettings.role.editor": "ویرایشگر",
  "vaultSettings.role.clerk": "ثبت‌کننده",
  "vaultSettings.role.viewer": "بیننده",
  "feature.balances": "مجموع حساب‌ها",
};

const ps: Record<keyof typeof en, string> = {
  "brand.wordmark": "کاټه.",
  "nav.menu": "مېنو",
  "nav.personal": "ستاسو لپاره",
  "nav.shop": "د دوکان لپاره",
  "nav.sarraf": "د صرافۍ لپاره",
  "nav.download": "ښکته کول",
  "nav.getApp": "اپ ترلاسه کړئ",
  "nav.downloadApp": "اپ ښکته کړئ",
  "nav.web": "کاټه وېب",
  "nav.pricing": "بیې",

  "home.title": "کاټه — د دوکان او کور لپاره د پور وړیا دفتر",
  "home.sub":
    "چې دوکاندار ستاسو په حساب کې څه ولیکي، هماغه شېبه ستاسو موبایل ته پیغام راځي چې څومره شول. ټول کور خبرېږي.",
  "personal.title": "کاټه — د شخصي پورونو وړیا یادښت",
  "personal.sub": "چاته مو ورکړل، له چا مو واخیستل؟ یو ځل یې ولیکئ. کاټه د هر کس پاتې پیسې ساتي.",
  "inventory.title": "کاټه — بل، ګدام او د پېرودونکي پور په یوه ځای کې",
  "inventory.sub":
    "له هر بل سره توکي له ګدامه کمېږي، نغدې پیسې ورځني دفتر ته ځي او پور د هماغه پېرودونکي حساب ته.",
  "hawala.title": "کاټه — د صرافانو لپاره د حوالو وړیا دفتر",
  "hawala.sub":
    "حواله یو ځل ولیکئ. کاټه مو کمېشن، نغدې پیسې او له هر صراف سره حساب برابروي او د پېرودونکي رسید جوړوي.",
  "pricing.title": "کاټه — تل وړیا ده. ګولډ د میاشتې 200 افغانۍ دی",
  "pricing.sub": "ګولډ مو زېرمه هم شمېري. د کال بیه 2,000 افغانۍ ده. 400 افغانۍ سپموئ.",
  "pricing.search":
    "کاټه د پېرودونکو د پور، بلونو او د نغدو کتاب لپاره وړیا اپ دی. ګولډ مو زېرمه هم شمېري. د کال بیه 2,000 افغانۍ ده. 400 افغانۍ سپموئ.",
  "links.title": "کاټه — اپ، ویډیوګانې او واټس‌اپ په یوه ځای کې",
  "links.sub":
    "اپ واخلئ، د کار طریقه یې وګورئ یا له چا وپوښتئ. د دې پاڼې ټولې پتې د کاټې خپلې دي.",

  // Pricing
  "pricing.eyebrow": "ساده بیې",
  "pricing.heading": "خپل ورځني حسابونه وړیا ثبت کړئ.",
  "pricing.banner.title": "کاټه ګولډ کومې نورې اسانتیاوې لري؟",
  "pricing.body":
    "د پېرودونکو حسابونه او د نغدو کتاب تل وړیا دي. په موبایل اپ کې بلونه هم تل وړیا دي. ګولډ مو زېرمه هم شمېري.",
  "pricing.free.badge": "د تل لپاره وړیا",
  "pricing.free.name": "وړیا کاټه",
  "pricing.free.currency": "افغانۍ",
  "pricing.free.period": "د وخت له محدودیت پرته",
  "pricing.free.body": "کاټه په انډرایډ، آیفون او وېب کې وړیا وکاروئ.",
  "pricing.free.item1": "اتومات شاتړ او همغږي",
  "pricing.free.item2": "څو کاروبارونه له جلا حساب کتاب سره",
  "pricing.free.item3": "د ټیم لاسرسی او واکونه",
  "pricing.free.item4":
    "بې انټرنېټه شخصي حساب کتاب، بېلابېلې پیسې او د سرو او سپینو زرو حساب په وزن",
  "pricing.free.item5": "ګډې راکړې ورکړې، تاییدونه، خبرتیاوې او یادونې",
  "pricing.free.item6": "د PDF / CSV حساب پاڼې او په واټس‌اپ کې شریکول",
  "pricing.free.item7": "عاید او لګښتونه او د هرې کاټې جلا ډشبورډ",
  "pricing.free.item8": "د بل پېرودونکي حساب ته د بیلانس لېږد",
  "pricing.free.item9": "د حوالو ورځنی دفتر، د رسید چاپ او په واټساپ یا ټیلیګرام کې شریکول",
  "pricing.free.note":
    "د حوالې، د حساب شریکولو، د ټیم د لاسرسي او شاتړ لپاره خپل حساب ته ننوځئ او له انټرنېټ سره وصل شئ. دا هم وړیا دي.",
  "pricing.free.cta": "وړیا اپ ترلاسه کړئ",
  "pricing.pro.badge": "اختیاري",
  "pricing.pro.name": "کاټه ګولډ",
  "pricing.pro.body":
    "بل ولیکئ. توکي له ګدام کمېږي، نغدې پیسې ورځني دفتر ته ځي او پور د هماغه پېرودونکي حساب ته.",
  "pricing.pro.month": "میاشت",
  "pricing.pro.item1": "له هر ثبت سره تر 4 انځورونو",
  "pricing.pro.item2": "له هر ثبت سره تر 2 دقیقو یو غږیز پیغام",
  "pricing.pro.item3": "ګدام له هر بل سره په خپله حسابېږي",
  "pricing.pro.item4": "د ټولو کاټو چارټونه په یوه پاڼه کې",
  "pricing.pro.item5": "له هر ثبت سره یو PDF",
  "pricing.pro.item6": "د موبایل اپ پر لومړۍ پاڼه اعلان نشته",
  "pricing.pro.payment": "یو ځل پیسې ورکوئ. په خپله نه نوی کېږي او په خپله پیسې نه اخلي.",
  "pricing.pro.ways":
    "په حساب‌پی، اتوما پی، سرای شهزاده ته په حواله یا په بله لاره پیسې ورکړئ. په همدې حساب، په موبایل او وېب کې کار کوي.",
  "pricing.pro.getMonth": "1 میاشت",
  "pricing.pro.getYear": "1 کال",
  "pricing.pro.deal": "12 میاشتې د {count} میاشتو په بیه",
  "pricing.pro.saved": "{amount} سپموئ",
  "pricing.more": "د وړیا کاټې او ګولډ ټولې اسانتیاوې",
  "pricing.reassurance.title": "د ګولډ له پای وروسته څه کېږي؟",
  "pricing.reassurance.body":
    "هېڅ شی نه ړنګېږي. د پېرودونکو حسابونه، د نغدو کتاب او په موبایل اپ کې بلونه د پخوا په شان کار کوي. خپله ثبت شوې زېرمه لا هم لیدلی شئ. انځورونه، د PDF فایلونه او غږیز یادښتونه مو هم خلاصېږي. تر څو چې ګولډ بیا فعال نه شي، نوي انځورونه، PDF او غږیز یادښتونه نه شئ زیاتولی، زېرمه نه شئ بدلولی او په وېب کې نوي بلونه نه شئ لیکلی. که په بل کې مو د زېرمې توکي وي، خلاصولی یې شئ، خو نه یې ړنګولی شئ او نه یې توکي بدلولی شئ.",
  "pricing.faq.title": "عامې پوښتنې",
  "pricing.faq.q1": "ایا د پیل لپاره حساب ته اړتیا لرم؟",
  "pricing.faq.a1":
    "په موبایل کې له نوم لیکنې یا د پیسو له کارت پرته شخصي حساب کتاب پیلولی شئ. په وېب کې د کاټې کارولو لپاره وړیا خپل حساب ته ننوځئ.",
  "pricing.faq.q2": "ګولډ به څه وخت ګټور وي؟",
  "pricing.faq.a2":
    "چې توکي پلورئ او غواړئ پوه شئ چې څومره پاتې دي. له هر بل سره زېرمه کمېږي او وینئ چې کوم توکي لږ پاتې دي. په ګولډ کې له هر ثبت سره انځور، PDF او غږیز یادښت هم زیاتولی شئ.",
  "pricing.faq.q3": "ایا په خپله به رانه پیسې واخیستل شي؟",
  "pricing.faq.a3":
    "نه. د یوې میاشتې یا یوه کال لپاره یو ځل پیسې ورکوئ. ګولډ په خپله نه نوی کېږي. چې پای ته ورسېږي، حساب کتاب مو وړیا پاتې کېږي.",
  "pricing.faq.q4": "د ګولډ پیسې څنګه ورکړم؟",
  "pricing.faq.a4":
    "یوه میاشت یا یو کال وټاکئ او خپل حساب ته ننوځئ. په حساب‌پی پیسې ورکړئ؛ ګولډ په خپله فعالېږي. حساب‌پی نه لرئ؟ په واټساپ کې راته ولیکئ او په اتوما پی، سرای شهزاده ته په حواله یا په بله لاره یې ورکړئ. د کاټې یو کس ځواب درکوي.",
  "pricing.faq.q5": "زما همکارانو ته هم ګولډ پکار دی؟",
  "pricing.faq.a5":
    "د پېرودونکو د حساب او د نغدو کتاب لپاره نه. په موبایل اپ کې د بل لپاره هم نه، که د زېرمې توکي پکې نه وي. ګولډ د یوه کس له حساب سره تړلی دی. که همکار مو زېرمه بدلوي، په وېب کې بل لیکي یا انځور زیاتوي، خپل ګولډ ورته پکار دی. تاسو ټاکئ چې څه کولی شي.",
  "pricing.faq.q6": "په آیفون ګولډ اخیستلی شم؟",
  "pricing.faq.a6":
    "هو، همدلته په وېب‌پاڼه کې. په هماغه حساب ننوځئ چې په اپ کې یې کاروئ او پیسې ورکړئ. بیا ګولډ ستاسو د آیفون په اپ کې هم کار کوي.",
  "feature.summary":
    "پور پلور او هره ورکړه ثبت کړئ. کاټه د هر پېرودونکي پاتې حساب د هرې پیسې لپاره جلا ساتي.",
  "feature.open": "د فرهاد حساب وګورئ",
  "feature.back": "پاتې حسابونو ته ستنېدل",
  "feature.title": "له پلور نه تر حساب پاکولو پورې",
  "feature.home": "په کاټه کې د بهار مارکېټ د بېلګې پېرودونکو پاتې حسابونه",
  "feature.person": "په کاټه کې د فرهاد د حساب بېلګه، ۱۴٬۶۰۰ افغانۍ یې لا پاتې دي",
  "feature.offline.eyebrow": "بې انټرنېټه ثبت",
  "feature.offline.body":
    "پر خپل موبایل له نوم لیکنې پرته شخصي حساب پیل کړئ. پور یا ورکړه له انټرنېټ پرته هم ثبت کړئ.",
  "feature.shared.eyebrow": "ګډ حسابونه",
  "feature.shared.body":
    "پېرودونکي ته بلنه ورکړئ چې یوازې خپل حساب وویني. دواړه پاتې حساب لیدلای شئ او هرې نوې راکړې ورکړې ته تایید غوښتلای شئ.",
  "feature.businesses.eyebrow": "جلا دوکانونه",
  "feature.businesses.body":
    "خپل دوکان، بل کاروبار یا شراکت په جلا کاټو کې وساتئ. له اصلي پاڼې د هغوی ترمنځ واوړئ، پرته له دې چې حسابونه یې سره ګډ شي.",
  "feature.members.eyebrow": "د لاسرسي مدیریت",
  "feature.members.title": "د هر همکار واک وټاکئ.",
  "feature.members.body":
    "کاټې ته ننوځئ، د همکار ونډه وټاکئ او د بلنې لینک ورولېږئ. هر همکار له خپل موبایل څخه یوځای کېږي او د دوکان ټول حسابونه ویني.",
  "feature.members.point1": "سمونګر پلور ثبتولای، تېروتنه سمولای او راکړه ورکړه ړنګولای شي.",
  "feature.members.point2":
    "کارکوونکی نوې ورکړه ثبتولای شي، خو پخوانۍ راکړې ورکړې نشي بدلولای یا ړنګولای.",
  "feature.members.point3":
    "کتونکی پاتې حسابونه او ټولې راکړې ورکړې لیدلای شي، خو بدلون نشي راوستلی.",
  "feature.notifications.eyebrow": "د اپ دننه خبرتیاوې",
  "feature.notifications.body":
    "نوې راکړې ورکړې او د بیاکتنو پایلې د کاټې په خبرتیاوو کې یوځای وګورئ. د یوې راکړې ورکړې پر خبرتیا ټک وکړئ او هماغه ثبت له جزیاتو سره پرانیزئ.",
  "feature.bills.eyebrow": "بلونه او د حساب پاڼې",
  "feature.bills.body":
    "راکړې ورکړې او پاتې حساب د PDF په بڼه ولېږئ، یا د WhatsApp له لارې د بل لینک شریک کړئ. بل کس کولی شي لینک په خپل براوزر کې د کاټې له نصبولو پرته پرانیزي.",
  "feature.ping.eyebrow": "د WhatsApp یادونې",
  "feature.ping.body":
    "کاټه د پېرودونکي له پاتې حساب سره د WhatsApp پیغام چمتو کوي. ویې ګورئ، که غواړئ د بل لینک ورزیات کړئ او په WhatsApp کې یې ولېږئ.",
  "feature.backup.eyebrow": "شاتړ او بېرته راګرځول",
  "feature.backup.body":
    "خپل حساب ته ننوځئ څو د کاټه په کلاوډ کې خپل حسابونه همغږي او بېرته راواخلئ. د شاتړ په برخه کې Google Drive هم نښلولای شئ، څو د شاتړ وړ حسابونو کاپي په خپل ډرایو کې خوندي او په نوي ټیلیفون کې بېرته راواخلئ. له Google سره ننوتل او په ډرایو کې شاتړ جلا انتخابونه دي.",
  "extras.eyebrow": "د ورځني حساب کتاب لپاره",
  "extras.currencies.body": "افغانۍ، ډالر او نورې پیسې یوځای وساتئ؛ د هرې یوې پاتې حساب جلا وي.",
  "extras.search.body": "یادښتونه یا ټاکلي مبلغونه ولټوئ او راکړې ورکړې د نېټې له مخې چاڼ کړئ.",
  "extras.reminders.body":
    "د حساب د تعقیب نېټه وټاکئ او هغه یادونې چې وخت یې رسېدلی، په کاټه کې یوځای وګورئ.",
  "extras.lock.body": "د اپ اختیاري قلف وکاروئ او خپل حساب کتاب په ټیلیفون کې شخصي وساتئ.",

  "comparison.eyebrow": "د حساب کتاب اپونه پرتله کړئ",
  "comparison.title": "خپل غوراوي ښه وپېژنئ.",
  "comparison.caption": "د Kaata، ZoodHesab، Khatabook، DigiKhata او Baxak د امکاناتو پرتله",
  "comparison.featureLabel": "امکان",
  "comparison.status.yes": "شامل دی",
  "comparison.status.no": "شامل نه دی",
  "comparison.status.unknown": "تایید نه شو",
  "comparison.csvNote":
    "CSV ستاسو ثبتونه په منظم جدول کې ساتي؛ په اېکسل کې یې پرانیستلی شئ یا بل سیستم ته د لېږد لپاره یې چمتو کولی شئ.",
  "comparison.with": "کاټه ورسره پرتله کړئ",
  "comparison.reviewNote": "دا پرتله د کاټې د ارزونې او لاندې سرچینو پر بنسټ ده.",
  "comparison.reviewLink": "د کاټې له خوا د محصولاتو ارزونه",
  "comparison.scrollHint":
    "د ټولو اپونو د پرتله کولو لپاره جدول یوې خوا ته کش کړئ. د امکاناتو نومونه په لید کې پاتې کېږي.",
  "comparison.unknownNote":
    "کرښه یعنې دا امکان په کتل شویو سرچینو کې تایید نه شو؛ دا مانا نه لري چې اپ یې نه لري.",
  "comparison.scopeNote":
    "امکانات د پلان، سیستم او سیمې له مخې توپیر لرلای شي. د تازه جزیاتو لپاره له وړاندې کوونکي سره یې وګورئ.",
  "comparison.badgeNote": "نښې بیې یا هغه سیستم روښانوي چې تړلې سرچینې تایید کړی دی.",
  "comparison.reviewed": "د کتنې نېټه:",
  "comparison.sources": "سرچینې او د پرتله کولو لمن",
  "comparison.sourceLink": "{brand}: {source}",
  "comparison.note.android": "Android",
  "comparison.note.iphone": "iPhone",
  "comparison.note.googleDrive": "Google Drive",
  "comparison.note.paid": "پیسې غواړي",
  "comparison.note.freemium": "وړیا او په پیسو اسانتیاوې",
  "comparison.note.iphoneFreemium": "وړیا او په پیسو اسانتیاوې (آیفون)",
  "comparison.sourceKind.website": "رسمي وېبپاڼه",
  "comparison.sourceKind.googlePlay": "د Google Play پاڼه",
  "comparison.sourceKind.appStore": "د App Store پاڼه",
  "comparison.sourceKind.privacy": "د محرمیت تګلاره",
  "comparison.sourceKind.help": "رسمي لارښود",
  "comparison.sourceKind.featureGuide": "د امکاناتو رسمي لارښود",
  "comparison.sourceKind.features": "رسمي امکانات",
  "comparison.sourceKind.terms": "د کارولو شرطونه",
  "comparison.sourceKind.publishedCopy": "د امکاناتو رسمي جزیات",
  "comparison.feature.staff": "د ټیم غړي او د لاسرسي واکونه",
  "comparison.feature.shared": "د دواړو لورو ګډې راکړې ورکړې",
  "comparison.sharedNote":
    "ګډې راکړې ورکړې د دواړو لورو ګډ حساب دی، چې د ثبت واکونه او اختیاري تایید لري.",
  "comparison.feature.withoutAccount": "له نوم‌لیکنې پرته پیل",
  "comparison.feature.freeNoTrial": "وړیا حساب کتاب د وخت له محدودیت پرته",
  "comparison.feature.csv": "د حساب معلومات په CSV کې صادرول",
  "footer.tagline": "د کور، دوکان او صرافۍ لپاره د حساب دفتر. په کابل کې جوړه شوې.",
  "footer.product": "کاټه",
  "footer.download": "ښکته کول",
  "footer.links": "زموږ ټول لینکونه",
  "footer.how": "څنګه کار کوي",
  "footer.inside": "څه پکې شته",
  "footer.company": "شرکت",
  "footer.contact": "په WhatsApp کې اړیکه ونیسئ",
  "footer.privacy": "محرمیت",
  "footer.terms": "شرطونه",
  "footer.deleteAccount": "حساب ړنګ کړئ",
  "footer.followFacebook": "کاټه په Facebook کې تعقیب کړئ",
  "footer.followInstagram": "کاټه په Instagram کې تعقیب کړئ",
  "footer.followTiktok": "کاټه په TikTok کې تعقیب کړئ",
  "footer.followYoutube": "کاټه په YouTube کې تعقیب کړئ",
  "footer.followLinkedIn": "کاټه په LinkedIn کې تعقیب کړئ",
  "footer.copyright": "© 2026 کاټه · په کابل کې جوړه شوې.",
  "footer.owner": "کاټه د KAKA MALEM LTD محصول دی.",
  "download.title": "کاټه ښکته کړئ",
  "download.sub": "د اندروید یا آیفون لپاره وړیا اپ ترلاسه کړئ.",
  "download.scan": "د ښکته کولو لپاره په موبایل سکین کړئ",
  "download.web": "کاټه وېب پرانیزئ",
  "download.webBody":
    "په کمپیوټر کې خپل حساب ته ننوځئ او له خپلې ډلې سره په هماغه دفتر کې کار وکړئ.",
  "download.assurance": "له نوم لیکنې یا د پیسو له کارت پرته شخصي حساب کتاب پیل کړئ.",
  "download.appStoreButton": "له App Store څخه یې ښکته کړئ",
  "download.playStoreButton": "له Google Play څخه یې ترلاسه کړئ",
  "download.demo.title": "د کاټې د کارولو لار",
  "download.demo.body": "په دې لنډه ویډیو کې وګورئ چې د خپل دوکان حساب په کاټه کې څنګه وساتئ.",
  "download.demo.youtube": "په YouTube کې یې وګورئ",
  "notFound.kicker": "404",
  "notFound.title": "دا پاڼه نشته.",
  "notFound.body":
    "ښايي لینک زوړ وي یا ناسم لیکل شوی وي. که چا بلنه درلېږلې وي، له هغه څخه نوی لینک وغواړئ.",
  "notFound.back": "بېرته کاټې ته",
  "invite.loading": "بلنه پورته کېږي",
  "invite.kicker": "بلنه",
  "invite.error.unavailable.title": "دا بلنه د کارولو وړ نه ده",
  "invite.error.unavailable.body":
    "ښايي موده یې تېره شوې وي، بېرته اخیستل شوې وي یا لا دمخه منل شوې وي. له بلونکي کس څخه نوی لینک وغواړئ.",
  "invite.error.rateLimited.title": "ډېرې هڅې شوې دي",
  "invite.error.rateLimited.body":
    "د اوس لپاره مو د دې لینک کارول محدود کړي دي. {wait} صبر وکړئ او بیا هڅه وکړئ، یا له بلونکي کس څخه نوی لینک وغواړئ.",
  "invite.error.rateLimited.minutes": "شاوخوا {count} دقیقې",
  "invite.error.rateLimited.fallbackWait": "څو دقیقې",
  "invite.error.network.title": "له کاټې سره اړیکه نه نیول کېږي",
  "invite.error.network.body":
    "خپله انټرنېټي اړیکه وګورئ او بیا هڅه وکړئ. که ستونزه دوام وکړي، له بلونکي کس څخه وغواړئ چې بلنه بیا ولېږي.",
  "invite.error.server.title": "یوه ستونزه پېښه شوه",
  "invite.error.server.body":
    "یوه دقیقه وروسته بیا هڅه وکړئ. که بیا هم کار ونه کړي، له بلونکي کس څخه وغواړئ چې بلنه بیا ولېږي.",
  "invite.tryAgain": "بیا هڅه وکړئ",
  "invite.backHome": "بېرته کاټې ته",
  "invite.youreInvited": "تاسو ته بلنه درکړل شوې",
  "invite.join": "له {name} سره یوځای شئ",
  "invite.takeOwnership": "د {name} مالکیت واخلئ",
  "invite.privacyNote.ownership":
    "د کاټې په نوې نسخه کې د هغه ایمیل له لارې بلنه ومنئ چې مالک ورته بلنه لېږلې ده. تاسو به مالک شئ او پخوانی مالک به سمونګر پاتې شي. یوازې د دې پاڼې پرانیستل مالکیت نه لېږدوي.",
  "invite.asRole": "د {role} په توګه",
  "invite.role.owner": "مالک",
  "invite.role.editor": "سمونګر",
  "invite.role.viewer": "کتونکی",
  "invite.invitedBy": "بلنه درکوونکی",
  "invite.email": "ایمیل",
  "invite.expires": "د پای وخت",
  "invite.expires.expired": "موده تېره شوې",
  "invite.expires.minutes": "په {count} دقیقو کې",
  "invite.expires.hours": "په {count} ساعتونو کې",
  "invite.expires.days": "په {count} ورځو کې",
  "invite.expires.soon": "ژر",
  "invite.openInApp": "په کاټه کې یې خلاص کړئ",
  "invite.downloadFallback": "لا کاټه نه لرئ؟ ښکته یې کړئ",
  "invite.afterInstall": "تر نصبولو وروسته دې پاڼې ته بېرته راشئ او «په کاټه کې یې خلاص کړئ» ووهئ.",
  "invite.desktopHint":
    "په خپل ټیلیفون کې کاټه خلاصه کړئ، بیا دا کوډ په «ناځوابو بلنو» کې پیسټ کړئ:",
  "invite.codeLabel": "د بلنې کوډ",
  "invite.privacyNote.view":
    "کاټه ستاسو حساب کتاب یوازې هغو خلکو ته ښيي چې تاسو ورته بلنه ورکړې ده. د دې بلنې په منلو تاسو کولی شئ د دې دوکان راکړې ورکړې په خپل ټیلیفون کې وګورئ.",
  "invite.privacyNote.edit":
    "کاټه ستاسو حساب کتاب یوازې هغو خلکو ته ښيي چې تاسو ورته بلنه ورکړې ده. د دې بلنې په منلو تاسو کولی شئ د دې دوکان راکړې ورکړې په خپل ټیلیفون کې سمې کړئ.",

  "home.tab.collect": "د اخیستلو پیسې",
  "home.tab.pay": "د ورکولو پیسې",
  "vaultSettings.role.editor": "سمونګر",
  "vaultSettings.role.clerk": "کارکوونکی",
  "vaultSettings.role.viewer": "کتونکی",
  "feature.balances": "د حسابونو ټولیز",
};

export const TABLES = { en, fa, ps };

export type TKey = keyof typeof en;

/** The title and the search description of a public page. */
export function pageWords(lang: Lang, path: string) {
  const page =
    (["personal", "inventory", "hawala", "pricing", "links", "download"] as const).find(
      (slug) => path === "/" + slug,
    ) ?? "home";
  const copy = TABLES[lang];
  return {
    title: copy[`${page}.title`],
    description: copy[page === "pricing" ? "pricing.search" : (`${page}.sub` as const)],
  };
}

export function savedLanguage(): string | null {
  try {
    return window.localStorage.getItem(LANG_KEY);
  } catch {
    // Storage can be unavailable; the page still picks a language.
    return null;
  }
}

export function saveLanguage(lang: Lang) {
  try {
    window.localStorage.setItem(LANG_KEY, lang);
  } catch {
    // per-session only
  }
}

export function browserLanguages(): readonly string[] {
  if (typeof navigator === "undefined") return [];
  return navigator.languages?.length ? navigator.languages : [navigator.language];
}

type I18nValue = {
  lang: Lang;
  /** The language part of the address, such as "/ps", or "" without one. */
  base: string;
  setLang: (lang: Lang) => void;
  isRTL: boolean;
  t: (key: TKey, vars?: Record<string, string | number>) => string;
};

const I18nContext = createContext<I18nValue | null>(null);

export function I18nProvider({
  children,
  pathname = "/",
  visit,
  base = "",
  initial,
  onChoose,
}: {
  children: ReactNode;
  /** The page without the language part of its address. */
  pathname?: string;
  visit?: { lang: Lang; key: string };
  base?: string;
  initial?: Lang;
  onChoose?: (lang: Lang) => void;
}) {
  const [preference, setPreference] = useState<{ lang: Lang; chosenOn?: string }>(() => ({
    lang: initial ?? detectLanguage(savedLanguage(), browserLanguages()),
  }));
  // A banner only supplies a language for its own history entry. A manual
  // language change still takes precedence and persists as usual.
  const visitKey = visit?.key;
  const lang = visit && preference.chosenOn !== visitKey ? visit.lang : preference.lang;
  setShownLanguage(lang);

  // Keep the document element in sync so native form controls, text
  // alignment defaults, scrollbars and the title all follow the language.
  useEffect(() => {
    document.documentElement.lang = lang;
    document.documentElement.dir = isRtlLanguage(lang) ? "rtl" : "ltr";
    // Workspace routes own their page-specific titles, including on language
    // changes. A parent language effect must not overwrite the auth page title.
    const path = pathname.toLowerCase().replace(/\/$/, "") || "/";
    const { title, description } = pageWords(lang, path);
    if (!/^\/app(?:\/|$)/.test(path)) document.title = title;
    if (isSitePath(path)) {
      document
        .querySelector('link[rel="canonical"]')
        ?.setAttribute("href", canonicalHref(base, path));
    }
    // Social previews keep the copy from the prerendered document.
    // Page title and search description still follow the visitor's UI language.
    document.querySelector('meta[name="description"]')?.setAttribute("content", description);
  }, [lang, pathname, base]);

  const setLang = useCallback(
    (next: Lang) => {
      saveLanguage(next);
      setPreference({ lang: next, chosenOn: visitKey });
      onChoose?.(next);
    },
    [visitKey, onChoose],
  );

  const value = useMemo<I18nValue>(
    () => ({
      lang,
      base,
      setLang,
      isRTL: isRtlLanguage(lang),
      t: (key, vars) => {
        let s = TABLES[lang][key] ?? en[key] ?? key;
        if (vars) {
          for (const [k, v] of Object.entries(vars)) {
            // Not replaceAll: Chrome before 85 and iOS before 13.4 don't have it.
            s = s.split(`{${k}}`).join(String(v));
          }
        }
        return s;
      },
    }),
    [lang, base, setLang],
  );

  return <I18nContext.Provider value={value}>{children}</I18nContext.Provider>;
}

export function useI18n(): I18nValue {
  const ctx = useContext(I18nContext);
  if (!ctx) throw new Error("useI18n must be used inside <I18nProvider>");
  return ctx;
}
